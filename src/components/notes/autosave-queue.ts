export type KeySaveStatus = "saved" | "saving" | "unsaved" | "error";

export const MAX_KEEPALIVE_BYTES = 60_000;

type KeySlot<P> = {
  pending: P | null;
  timer: ReturnType<typeof setTimeout> | null;
  inFlight: Promise<boolean> | null;
  status: KeySaveStatus;
};

export type AutosaveQueueOptions<P, R> = {
  delayMs: number;
  merge: (earlier: P, later: P) => P;
  send: (key: string, payload: P, options: { keepalive: boolean }) => Promise<R>;
  estimateBytes: (payload: P) => number;
  onSaved?: (key: string, result: R, payload: P) => void;
  onError?: (key: string, error: unknown, payload: P) => void;
  onStatusChange?: (key: string, status: KeySaveStatus) => void;
};

/**
 * Per-key debounced autosave queue.
 *
 * Isolates pending, in-flight, and failed retry payloads by key (note ID or journal date) so
 * switching notes/dates while a request is in flight never drops or cross-contaminates edits.
 */
export class AutosaveQueue<P, R> {
  private slots = new Map<string, KeySlot<P>>();
  private opts: AutosaveQueueOptions<P, R>;

  constructor(opts: AutosaveQueueOptions<P, R>) {
    this.opts = opts;
  }

  private getSlot(key: string): KeySlot<P> {
    let slot = this.slots.get(key);
    if (!slot) {
      slot = { pending: null, timer: null, inFlight: null, status: "saved" };
      this.slots.set(key, slot);
    }
    return slot;
  }

  private setStatus(key: string, slot: KeySlot<P>, status: KeySaveStatus) {
    if (slot.status !== status) {
      slot.status = status;
      this.opts.onStatusChange?.(key, status);
    }
  }

  getStatus(key: string): KeySaveStatus {
    return this.slots.get(key)?.status ?? "saved";
  }

  hasPending(key: string): boolean {
    const slot = this.slots.get(key);
    return Boolean(slot && (slot.pending !== null || slot.inFlight !== null));
  }

  /** Schedules a debounced save for `key`, merging onto any unsent or failed payload for that key. */
  schedule(key: string, patch: P) {
    const slot = this.getSlot(key);
    slot.pending = slot.pending !== null ? this.opts.merge(slot.pending, patch) : patch;
    this.setStatus(key, slot, "unsaved");

    if (slot.timer) clearTimeout(slot.timer);
    slot.timer = setTimeout(() => {
      slot.timer = null;
      void this.flush(key);
    }, this.opts.delayMs);
  }

  /** Cancels any pending timer/payload for `key` (e.g. after deleting the item). */
  discard(key: string) {
    const slot = this.slots.get(key);
    if (!slot) return;
    if (slot.timer) {
      clearTimeout(slot.timer);
      slot.timer = null;
    }
    slot.pending = null;
    this.setStatus(key, slot, "saved");
  }

  /**
   * Immediately flushes any pending save for `key` (waiting for any in-flight save on `key` first).
   * Returns `true` only if all edits for `key` are saved cleanly.
   */
  async flush(key: string, options?: { keepalive?: boolean }): Promise<boolean> {
    const slot = this.slots.get(key);
    if (!slot) return true;

    if (slot.timer) {
      clearTimeout(slot.timer);
      slot.timer = null;
    }

    if (slot.inFlight) {
      const prevOk = await slot.inFlight;
      if (!prevOk) return false;
    }

    if (slot.pending === null) {
      return slot.status !== "error";
    }

    const payload = slot.pending;
    slot.pending = null;
    this.setStatus(key, slot, "saving");

    const useKeepalive = Boolean(options?.keepalive) && this.opts.estimateBytes(payload) <= MAX_KEEPALIVE_BYTES;

    const run = (async (): Promise<boolean> => {
      try {
        const result = await this.opts.send(key, payload, { keepalive: useKeepalive });
        this.opts.onSaved?.(key, result, payload);
        if (slot.pending !== null) {
          this.setStatus(key, slot, "unsaved");
        } else {
          this.setStatus(key, slot, "saved");
        }
        return true;
      } catch (error) {
        // Restore failed payload beneath any newer edits made while in flight
        slot.pending = slot.pending !== null ? this.opts.merge(payload, slot.pending) : payload;
        this.setStatus(key, slot, "error");
        this.opts.onError?.(key, error, payload);
        return false;
      } finally {
        slot.inFlight = null;
      }
    })();

    slot.inFlight = run;
    const ok = await run;

    // If newer edits arrived while this request was in flight, flush them too
    if (ok && slot.pending !== null && !slot.timer) {
      return this.flush(key, options);
    }
    return ok;
  }

  /** Flushes every key that currently has a pending payload or timer. */
  async flushAll(options?: { keepalive?: boolean }): Promise<boolean> {
    const keys: string[] = [];
    for (const [key, slot] of this.slots) {
      if (slot.timer) {
        clearTimeout(slot.timer);
        slot.timer = null;
      }
      if (slot.pending !== null || slot.inFlight !== null) {
        keys.push(key);
      }
    }
    if (keys.length === 0) return true;
    const results = await Promise.all(keys.map((k) => this.flush(k, options)));
    return results.every(Boolean);
  }
}
