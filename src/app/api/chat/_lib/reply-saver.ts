import { saveReplyProgress, type ReplyProgress } from "./sessions";

const SAVE_INTERVAL_MS = 1000;

export type ReplySaver = {
  /** Saves the current progress now, after any save already under way. */
  saveNow: () => Promise<void>;
  /** Ends the regular saves and waits for the last one, so it cannot overwrite the final result. */
  close: () => Promise<void>;
};

/**
 * Saves a running reply about once a second, so it can be picked up after a page change or refresh.
 * Each save is also the heartbeat that shows the reply is alive, and the check for a Stop request.
 */
export function startReplySaver(options: {
  messageId: string;
  getProgress: () => ReplyProgress;
  /** The user pressed Stop, or the chat was deleted. */
  onStop: () => void;
}): ReplySaver {
  let lastSave = Promise.resolve();
  let saving = false;

  async function save() {
    saving = true;
    try {
      const status = await saveReplyProgress(options.messageId, options.getProgress());
      if (status !== "streaming") options.onStop();
    } catch (error) {
      // The next save has the same content and more, so one failure must not end the reply.
      console.error("Could not save chat reply progress:", error);
    } finally {
      saving = false;
    }
  }

  const saveNow = () => (lastSave = lastSave.then(save));
  const timer = setInterval(() => {
    if (!saving) void saveNow();
  }, SAVE_INTERVAL_MS);

  return {
    saveNow,
    close: () => {
      clearInterval(timer);
      return lastSave;
    },
  };
}
