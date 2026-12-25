export type KeySaveStatus = "saved" | "saving" | "unsaved" | "error";

export const MAX_KEEPALIVE_BYTES = 60_000;

type KeySlot<P> = {
  pending: P | null;
  inFlightPayload: P | null;
  inFlightKeepalive: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  inFlight: Promise<boolean> | null;
  status: KeySaveStatus;
  generation: number;
  dispatchSeq: number;
};

export type AutosaveSendOptions = {
  keepalive: boolean;
  forceRefresh?: boolean;
};

export type AutosaveFlushOptions = {
  keepalive?: boolean;
  forceRefresh?: boolean;
};

export type AutosaveQueueOptions<P, R> = {
  delayMs: number;
  merge: (earlier: P, later: P) => P;
  send: (key: string, payload: P, options: AutosaveSendOptions) => Promise<R>;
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
        inFlightKeepalive: false,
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
    slot.inFlightKeepalive = false;
    this.setStatus(key, slot, "saved");
  }

  private dispatchPayload(
    key: string,
    slot: KeySlot<P>,
    payload: P,
    requestKeepalive: boolean,
    forceRefresh = false,
  ): Promise<boolean> {
    const useKeepalive = requestKeepalive && this.opts.estimateBytes(payload) <= MAX_KEEPALIVE_BYTES;

    slot.inFlightPayload = payload;
    slot.inFlightKeepalive = useKeepalive;
    this.setStatus(key, slot, "saving");

    const gen = slot.generation;
    const seq = (slot.dispatchSeq += 1);

    const run = (async (): Promise<boolean> => {
      try {
        const result = await this.opts.send(key, payload, { keepalive: useKeepalive, forceRefresh });
        if (slot.generation !== gen || slot.dispatchSeq !== seq) return true;
        this.opts.onSaved?.(key, result, payload);
        slot.inFlightPayload = null;
        slot.inFlightKeepalive = false;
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
        slot.inFlightKeepalive = false;
        this.setStatus(key, slot, "error");
        this.opts.onError?.(key, error, payload);
        return false;
      } finally {
        if (slot.dispatchSeq === seq) {
          slot.inFlight = null;
          slot.inFlightPayload = null;
          slot.inFlightKeepalive = false;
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
   * - In `keepalive` teardown mode (`pagehide`): immediately sends pending edits (merged with any
   *   in-flight fields) OR re-sends an in-flight non-keepalive payload with `keepalive: true` so
   *   teardown cannot cancel an uncompleted normal fetch.
   */
  async flush(key: string, options?: AutosaveFlushOptions): Promise<boolean> {
    const slot = this.slots.get(key);
    if (!slot) return true;

    if (slot.timer) {
      clearTimeout(slot.timer);
      slot.timer = null;
    }

    if (options?.keepalive) {
      if (slot.pending !== null) {
        const combined =
          slot.inFlightPayload !== null ? this.opts.merge(slot.inFlightPayload, slot.pending) : slot.pending;
        slot.pending = null;
        return this.dispatchPayload(key, slot, combined, true, Boolean(options?.forceRefresh));
      }
      if (slot.inFlightPayload !== null && !slot.inFlightKeepalive) {
        return this.dispatchPayload(key, slot, slot.inFlightPayload, true, Boolean(options?.forceRefresh));
      }
    }

    while (true) {
      if (slot.inFlight) {
        const prevOk = await slot.inFlight;
        if (!prevOk) return false;
        continue;
      }
      if (slot.pending !== null) {
        const payload = slot.pending;
        slot.pending = null;
        const ok = await this.dispatchPayload(
          key,
          slot,
          payload,
          Boolean(options?.keepalive),
          Boolean(options?.forceRefresh),
        );
        if (!ok) return false;
        continue;
      }
      return slot.status !== "error";
    }
  }

  /** Flushes every key that currently has a pending payload or active request. */
  async flushAll(options?: AutosaveFlushOptions): Promise<boolean> {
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
