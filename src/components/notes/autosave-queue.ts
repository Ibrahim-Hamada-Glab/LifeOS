export type KeySaveStatus = "saved" | "saving" | "unsaved" | "error";

export const MAX_KEEPALIVE_BYTES = 60_000;

type KeySlot<P> = {
  pending: P | null;
  inFlightPayload: P | null;
  timer: ReturnType<typeof setTimeout> | null;
  inFlight: Promise<boolean> | null;
  status: KeySaveStatus;
  generation: number;
  dispatchSeq: number;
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
      slot = {
        pending: null,
        inFlightPayload: null,
        timer: null,
        inFlight: null,
        status: "saved",
        generation: 0,
        dispatchSeq: 0,
      };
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

  /**
   * Returns any unsaved or currently in-flight payload for `key` (merged in chronological order),
   * or `null` when `key` has no pending/in-flight edits.
   */
  getUnsaved(key: string): P | null {
    const slot = this.slots.get(key);
    if (!slot) return null;
    if (slot.inFlightPayload !== null && slot.pending !== null) {
      return this.opts.merge(slot.inFlightPayload, slot.pending);
    }
    return slot.pending ?? slot.inFlightPayload;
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

  /** Cancels any pending timer/payload and ignores any stale in-flight error for `key` (e.g. after delete). */
  discard(key: string) {
    const slot = this.slots.get(key);
    if (!slot) return;
    slot.generation += 1;
    if (slot.timer) {
      clearTimeout(slot.timer);
      slot.timer = null;
    }
    slot.pending = null;
    slot.inFlightPayload = null;
    this.setStatus(key, slot, "saved");
  }

  private dispatchPending(key: string, slot: KeySlot<P>, requestKeepalive: boolean): Promise<boolean> {
    const pending = slot.pending!;
    // During immediate pagehide keepalive while another non-keepalive request is in flight,
    // include the in-flight fields beneath pending so teardown cannot drop the earlier fields.
    const payload =
      requestKeepalive && slot.inFlightPayload !== null
        ? this.opts.merge(slot.inFlightPayload, pending)
        : pending;

    slot.pending = null;
    slot.inFlightPayload = payload;
    this.setStatus(key, slot, "saving");

    const gen = slot.generation;
    const seq = (slot.dispatchSeq += 1);
    const useKeepalive = requestKeepalive && this.opts.estimateBytes(payload) <= MAX_KEEPALIVE_BYTES;

    const run = (async (): Promise<boolean> => {
      try {
        const result = await this.opts.send(key, payload, { keepalive: useKeepalive });
        if (slot.generation !== gen || slot.dispatchSeq !== seq) return true;
        this.opts.onSaved?.(key, result, payload);
        slot.inFlightPayload = null;
        if (slot.pending !== null) {
          this.setStatus(key, slot, "unsaved");
        } else {
          this.setStatus(key, slot, "saved");
        }
        return true;
      } catch (error) {
        if (slot.generation !== gen || slot.dispatchSeq !== seq) return false;
        // Restore failed payload beneath any newer edits made while in flight
        slot.pending = slot.pending !== null ? this.opts.merge(payload, slot.pending) : payload;
        slot.inFlightPayload = null;
        this.setStatus(key, slot, "error");
        this.opts.onError?.(key, error, payload);
        return false;
      } finally {
        if (slot.dispatchSeq === seq) {
          slot.inFlight = null;
          slot.inFlightPayload = null;
        }
      }
    })();

    slot.inFlight = run;
    return run;
  }

  /**
   * Flushes any pending save for `key`.
   * - In normal mode: loops until every in-flight save AND follow-up pending edit has completed,
   *   returning `true` only once `key` is fully persisted with no errors.
   * - In `keepalive` teardown mode (`pagehide`): dispatches any pending payload synchronously
   *   without awaiting an earlier in-flight request so edits are not lost during tab close.
   */
  async flush(key: string, options?: { keepalive?: boolean }): Promise<boolean> {
    const slot = this.slots.get(key);
    if (!slot) return true;

    if (slot.timer) {
      clearTimeout(slot.timer);
      slot.timer = null;
    }

    if (options?.keepalive && slot.pending !== null) {
      return this.dispatchPending(key, slot, true);
    }

    while (true) {
      if (slot.inFlight) {
        const prevOk = await slot.inFlight;
        if (!prevOk) return false;
        continue;
      }
      if (slot.pending !== null) {
        const ok = await this.dispatchPending(key, slot, Boolean(options?.keepalive));
        if (!ok) return false;
        continue;
      }
      return slot.status !== "error";
    }
  }

  /** Flushes every key that currently has a pending payload or active request. */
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
