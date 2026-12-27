import { describe, expect, it, vi } from "vitest";
import { clearStoredFocusSession, onClearStoredFocusSession } from "@/components/focus/focus-context";
import {
  clampTimerPosition,
  computeFocusDurationMinutes,
  countsTowardTodayFocus,
  detachFocusTask,
  effectiveFocusScope,
  FOCUS_COMPLETE_LOCK_STORAGE_KEY,
  FOCUS_SESSION_STORAGE_KEY,
  formatClock,
  hasDifferentStoredScope,
  hydrateStoredFocusSession,
  isLocalStorageEvent,
  isPersistedRunStale,
  isRunAlreadyCompleted,
  MAX_COMPLETED_RUN_HISTORY,
  nextTimerCornerPosition,
  parseCompletedRunsState,
  parseStoredTimerPosition,
  readStoredFocusRaw,
  reconcileCompletionStorage,
  recordCompletedRun,
  resetFocusSession,
  resolveFocusCompletedAt,
  resolveFocusStorageScope,
  resumeFocusSession,
  saveFocusWithDeletedTaskFallback,
  serializeCompletedRunsState,
  serializeFocusSession,
  serializeTimerPosition,
  shouldAbortPostSaveStorageWrite,
  shouldClearStoredFocusOnMount,
  shouldIgnoreInFlightRunEcho,
  shouldPersistFocusSession,
  transitionAfterFocusComplete,
  withStorageLeaseLock,
  type ActiveFocusSession,
  type CompletedFocusRunRecord,
  type StorageLike,
} from "@/components/focus/focus-state";
import { formatFocusDuration } from "@/components/focus/format-duration";
import {
  applyInboxCapture,
  applyInboxConvert,
  applyInboxDelete,
  applyInboxPage,
  mergeSortedInbox,
  type InboxItemView,
  type InboxListState,
} from "@/components/inbox/inbox-state";
import {
  createSpeechController,
  type SpeechErrorKind,
  type SpeechRecognitionErrorEventLike,
  type SpeechRecognitionEventLike,
  type SpeechRecognitionLike,
} from "@/components/inbox/use-speech-capture";
import ar from "@/i18n/ar";
import { createI18n } from "@/i18n/create-i18n";
import en from "@/i18n/en";
import { ApiError } from "@/lib/client-api";

describe("formatFocusDuration & formatClock", () => {
  const enI18n = createI18n("en", en);
  const arI18n = createI18n("ar", ar);

  it("formats minutes, exact hours, and mixed hours/minutes in English and Arabic", () => {
    expect(formatFocusDuration(enI18n.t, 0)).toBe("0m");
    expect(formatFocusDuration(enI18n.t, -5)).toBe("0m");
    expect(formatFocusDuration(enI18n.t, 25)).toBe("25m");
    expect(formatFocusDuration(enI18n.t, 60)).toBe("1h");
    expect(formatFocusDuration(enI18n.t, 75)).toBe("1h 15m");

    expect(formatFocusDuration(arI18n.t, 0)).toBe("0 د");
    expect(formatFocusDuration(arI18n.t, 50)).toBe("50 د");
    expect(formatFocusDuration(arI18n.t, 120)).toBe("2 س");
    expect(formatFocusDuration(arI18n.t, 95)).toBe("1 س 35 د");
  });

  it("formats MM:SS clocks safely even for NaN or negative values", () => {
    expect(formatClock(0)).toBe("00:00");
    expect(formatClock(5)).toBe("00:05");
    expect(formatClock(65)).toBe("01:05");
    expect(formatClock(1500)).toBe("25:00");
    expect(formatClock(-10)).toBe("00:00");
    expect(formatClock(Number.NaN)).toBe("00:00");
  });

  it("computes duration minutes for natural and early completion with a 1-minute floor", () => {
    expect(computeFocusDurationMinutes(1500, 0, false)).toBe(25);
    expect(computeFocusDurationMinutes(60, 0, false)).toBe(1);
    expect(computeFocusDurationMinutes(1500, 1490, true)).toBe(1);
    expect(computeFocusDurationMinutes(1500, 920, true)).toBe(10);
  });
});

describe("focus state machine & storage scope helpers", () => {
  const baseSession: ActiveFocusSession = {
    instanceId: 1,
    runId: "run-1",
    taskId: "task-1",
    taskTitle: "Write docs",
    preset: "focus",
    mode: "focus",
    totalSeconds: 1500,
    remainingSeconds: 1200,
    running: true,
    startedAt: "2026-06-15T10:00:00.000Z",
    endsAtMs: 1_700_000_000_000 + 1_200_000,
  };

  it("resolves tenant storage scope, disables on /login or logout, and defers persistence until hydrated and not saving", () => {
    expect(resolveFocusStorageScope(null, "owner")).toBeNull();
    expect(resolveFocusStorageScope("owner", "owner")).toBe("owner");
    expect(resolveFocusStorageScope("g-123", "owner")).toBe("guest:g-123");

    expect(effectiveFocusScope("/tasks", "owner", false)).toBe("owner");
    expect(effectiveFocusScope("/login", "owner", false)).toBeNull();
    expect(effectiveFocusScope("/login", "guest:g-123", false)).toBeNull();
    expect(effectiveFocusScope("/tasks", "owner", true)).toBeNull();

    // Only an unauthenticated mount (storageScope === null, e.g. expired guest on /login) clears storage here;
    // a halted stale tab with a non-null previous storageScope must never wipe a newly logged-in tenant's storage.
    expect(shouldClearStoredFocusOnMount(null)).toBe(true);
    expect(shouldClearStoredFocusOnMount("guest:g-123")).toBe(false);
    expect(shouldClearStoredFocusOnMount("owner")).toBe(false);

    // Persistence must stay off on initial mount commit before hydration commits (Strict Mode safe) and while saving.
    expect(shouldPersistFocusSession("owner", null)).toBe(false);
    expect(shouldPersistFocusSession("owner", "guest:g-123")).toBe(false);
    expect(shouldPersistFocusSession(null, null)).toBe(false);
    expect(shouldPersistFocusSession("owner", "owner")).toBe(true);
    expect(shouldPersistFocusSession("owner", "owner", true)).toBe(false);
  });

  it("hydrates a valid running session across tab close/reopen and stabilizes running serialization", () => {
    // 1s ticks while running produce identical serialized payloads so localStorage is not written every second.
    const rawTick1 = serializeFocusSession("owner", { ...baseSession, remainingSeconds: 1200 });
    const rawTick2 = serializeFocusSession("owner", { ...baseSession, remainingSeconds: 1199 });
    expect(rawTick1).toBe(rawTick2);

    // Paused sessions still serialize their exact remainingSeconds.
    const pausedRaw = serializeFocusSession("owner", { ...baseSession, running: false, remainingSeconds: 900, endsAtMs: null });
    expect(hydrateStoredFocusSession(pausedRaw, "owner", 1_700_099_000_000, 12).session).toMatchObject({
      instanceId: 12,
      runId: "run-1",
      running: false,
      remainingSeconds: 900,
      startedAt: baseSession.startedAt,
    });

    const result = hydrateStoredFocusSession(rawTick1, "owner", 1_700_000_000_000 + 600_000, 42);
    expect(result.invalidOrMismatched).toBe(false);
    expect(result.expiredOnLoad).toBe(false);
    expect(result.expiredAtMs).toBeNull();
    expect(result.session).toMatchObject({
      instanceId: 42,
      runId: "run-1",
      taskId: "task-1",
      taskTitle: "Write docs",
      running: true,
      remainingSeconds: 600,
    });
    // Finishing early after 10 elapsed minutes (600s elapsed -> 900s left) logs 10m.
    expect(computeFocusDurationMinutes(1500, 900, true)).toBe(10);
  });

  it("flags expiredOnLoad with exact expiredAtMs when a running timer finished while the tab was closed", () => {
    const raw = serializeFocusSession("owner", baseSession);
    const result = hydrateStoredFocusSession(raw, "owner", baseSession.endsAtMs! + 5_000, 7);
    expect(result.invalidOrMismatched).toBe(false);
    expect(result.expiredOnLoad).toBe(true);
    expect(result.expiredAtMs).toBe(baseSession.endsAtMs);
    expect(result.session).toMatchObject({
      instanceId: 7,
      runId: "run-1",
      running: false,
      remainingSeconds: 0,
      endsAtMs: null,
    });

    // Legacy snapshot without runId derives a deterministic runId so cross-tab dedup still works.
    const legacyRaw = JSON.stringify({
      scope: "owner",
      session: {
        taskId: "task-1",
        taskTitle: "Write docs",
        preset: "focus",
        mode: "focus",
        totalSeconds: 1500,
        remainingSeconds: 900,
        running: false,
        startedAt: "2026-06-15T10:00:00.000Z",
        endsAtMs: null,
      },
    });
    const legacyHydrated = hydrateStoredFocusSession(legacyRaw, "owner", 1_700_000_000_000, 8);
    expect(legacyHydrated.session?.runId).toBe("legacy:2026-06-15T10:00:00.000Z:focus:task-1:1500");
  });

  it("rejects sessions from another tenant scope and skips hydration when unauthenticated", () => {
    const raw = serializeFocusSession("owner", baseSession);

    const guestView = hydrateStoredFocusSession(raw, "guest:abc", 1_700_000_000_000, 2);
    expect(guestView).toEqual({ session: null, expiredOnLoad: false, expiredAtMs: null, invalidOrMismatched: true });

    const loginView = hydrateStoredFocusSession(raw, null, 1_700_000_000_000, 3);
    expect(loginView).toEqual({ session: null, expiredOnLoad: false, expiredAtMs: null, invalidOrMismatched: false });
  });

  it("discards corrupt JSON or non-numeric paused remainingSeconds instead of producing NaN", () => {
    expect(hydrateStoredFocusSession("{broken", "owner", 0, 1).invalidOrMismatched).toBe(true);

    const badPaused = JSON.stringify({
      scope: "owner",
      session: { ...baseSession, running: false, endsAtMs: null, remainingSeconds: "not-a-number" },
    });
    const res = hydrateStoredFocusSession(badPaused, "owner", 0, 1);
    expect(res).toEqual({ session: null, expiredOnLoad: false, expiredAtMs: null, invalidOrMismatched: true });
  });

  it("reads persistent localStorage first and falls back to legacy sessionStorage for migration", () => {
    const makeStore = (entries: Record<string, string> = {}): StorageLike => {
      const map = new Map(Object.entries(entries));
      return {
        getItem: (k) => map.get(k) ?? null,
        setItem: (k, v) => map.set(k, v),
        removeItem: (k) => {
          map.delete(k);
        },
      };
    };

    const primary = makeStore({ [FOCUS_SESSION_STORAGE_KEY]: "primary-json" });
    const legacy = makeStore({ [FOCUS_SESSION_STORAGE_KEY]: "legacy-json" });
    expect(readStoredFocusRaw(primary, legacy)).toEqual({ raw: "primary-json", migratedFromLegacy: false });
    expect(readStoredFocusRaw(makeStore(), legacy)).toEqual({ raw: "legacy-json", migratedFromLegacy: true });
    expect(readStoredFocusRaw(makeStore(), makeStore())).toEqual({ raw: null, migratedFromLegacy: false });

    const throwingStore: StorageLike = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => undefined,
      removeItem: () => undefined,
    };
    expect(readStoredFocusRaw(throwingStore, legacy)).toEqual({ raw: "legacy-json", migratedFromLegacy: true });
  });

  it("computes accurate completedAt timestamps, timezone-aware today counting, and cross-tab completed-run deduplication", () => {
    const startedAt = "2026-06-15T10:00:00.000Z";
    const expiredAtMs = Date.parse("2026-06-15T10:25:00.000Z");
    const reopenNowMs = Date.parse("2026-06-15T12:00:00.000Z");

    // Expired while tab closed -> credits completion to expiredAtMs.
    expect(resolveFocusCompletedAt(reopenNowMs, startedAt, false, expiredAtMs)).toBe("2026-06-15T10:25:00.000Z");
    // Early completion -> uses current timestamp.
    expect(resolveFocusCompletedAt(reopenNowMs, startedAt, true, expiredAtMs)).toBe("2026-06-15T12:00:00.000Z");
    // Clamps to [startedAt, nowMs] if clock drifted.
    expect(resolveFocusCompletedAt(reopenNowMs, startedAt, false, Date.parse("2026-06-15T09:50:00.000Z"))).toBe(startedAt);
    expect(resolveFocusCompletedAt(reopenNowMs, startedAt, false, Date.parse("2026-06-15T13:00:00.000Z"))).toBe(
      "2026-06-15T12:00:00.000Z",
    );

    // Same local day in Africa/Cairo (UTC+3 in summer) vs previous local day.
    expect(countsTowardTodayFocus("focus", "2026-06-15T20:30:00.000Z", Date.parse("2026-06-15T20:45:00.000Z"), "Africa/Cairo")).toBe(true);
    // 20:30 UTC is 23:30 Cairo (June 15), whereas 21:15 UTC is 00:15 Cairo (June 16) -> different local days!
    expect(countsTowardTodayFocus("focus", "2026-06-15T20:30:00.000Z", Date.parse("2026-06-15T21:15:00.000Z"), "Africa/Cairo")).toBe(false);
    // Breaks never count toward today's focus total.
    expect(countsTowardTodayFocus("break", "2026-06-15T20:30:00.000Z", Date.parse("2026-06-15T20:45:00.000Z"), "Africa/Cairo")).toBe(false);

    const makeRecord = (runId: string, ms = expiredAtMs): CompletedFocusRunRecord => ({
      scope: "owner",
      runId,
      mode: "focus",
      taskId: "task-1",
      addedMinutes: 25,
      taskTotalFocusMinutes: 50,
      completedAt: "2026-06-15T10:25:00.000Z",
      completedAtMs: ms,
    });

    // Retains bounded history of completed runIds so a suspended tab waking after newer runs still deduplicates.
    let history = recordCompletedRun(null, makeRecord("run-1"));
    history = recordCompletedRun(history, makeRecord("run-2"));
    history = recordCompletedRun(history, makeRecord("run-3"));
    const serialized = serializeCompletedRunsState(history);
    const parsed = parseCompletedRunsState(serialized, "owner");
    expect(parsed.invalidOrMismatched).toBe(false);
    expect(parsed.state?.latest.runId).toBe("run-3");
    expect(isRunAlreadyCompleted(parsed.state, "owner", "run-1")).toBe(true);
    expect(isRunAlreadyCompleted(parsed.state, "owner", "run-2")).toBe(true);
    expect(isRunAlreadyCompleted(parsed.state, "owner", "run-3")).toBe(true);
    expect(isRunAlreadyCompleted(parsed.state, "owner", "run-999")).toBe(false);

    // Caps history at MAX_COMPLETED_RUN_HISTORY and rejects mismatched tenant scopes or corrupt JSON.
    let capped = history;
    for (let i = 4; i <= MAX_COMPLETED_RUN_HISTORY + 10; i += 1) {
      capped = recordCompletedRun(capped, makeRecord(`run-${i}`));
    }
    expect(capped.recentRunIds).toHaveLength(MAX_COMPLETED_RUN_HISTORY);
    expect(isRunAlreadyCompleted(capped, "owner", `run-${MAX_COMPLETED_RUN_HISTORY + 10}`)).toBe(true);
    expect(isRunAlreadyCompleted(capped, "owner", "run-1")).toBe(false);

    // Backward-compatibly parses legacy single-record completed payloads.
    const legacyParsed = parseCompletedRunsState(JSON.stringify(makeRecord("legacy-run")), "owner");
    expect(legacyParsed.invalidOrMismatched).toBe(false);
    expect(isRunAlreadyCompleted(legacyParsed.state, "owner", "legacy-run")).toBe(true);

    // Flags scope mismatch and corrupt JSON so tenant-switch hydration cleans up localStorage.
    expect(parseCompletedRunsState(serialized, "guest:xyz")).toEqual({ state: null, invalidOrMismatched: true });
    expect(parseCompletedRunsState("{invalid", "owner")).toEqual({ state: null, invalidOrMismatched: true });
    expect(parseCompletedRunsState(null, "owner")).toEqual({ state: null, invalidOrMismatched: false });

    // Stale persisted-run detection catches suspended tabs even if another tab dismissed, started a newer run,
    // or switched tenants (while corrupt unparseable JSON does not falsely block a valid save).
    const rawRun1 = serializeFocusSession("owner", baseSession);
    const rawRun2 = serializeFocusSession("owner", { ...baseSession, runId: "run-2" });
    const rawOtherTenant = serializeFocusSession("guest:new", { ...baseSession, runId: "run-1" });
    expect(hasDifferentStoredScope(rawRun1, "owner")).toBe(false);
    expect(hasDifferentStoredScope(rawOtherTenant, "owner")).toBe(true);
    expect(hasDifferentStoredScope("{broken", "owner")).toBe(false);
    expect(hasDifferentStoredScope(null, "owner")).toBe(false);

    expect(isPersistedRunStale(rawRun1, "owner", "run-1", true, 1_700_000_000_000)).toBe(false);
    expect(isPersistedRunStale(rawRun2, "owner", "run-1", true, 1_700_000_000_000)).toBe(true);
    expect(isPersistedRunStale(rawOtherTenant, "owner", "run-1", true, 1_700_000_000_000)).toBe(true);
    expect(isPersistedRunStale(rawOtherTenant, "owner", "run-1", false, 1_700_000_000_000)).toBe(true);
    expect(isPersistedRunStale("{broken", "owner", "run-1", true, 1_700_000_000_000)).toBe(false);
    expect(isPersistedRunStale(null, "owner", "run-1", true, 1_700_000_000_000)).toBe(true);
    expect(isPersistedRunStale(null, "owner", "run-1", false, 1_700_000_000_000)).toBe(false);
  });

  it("serializes cross-tab completion deterministically via localStorage lease fallback when Web Locks are unavailable", async () => {
    const createFakeClock = (startMs = 1_000_000) => {
      let time = startMs;
      const queue: Array<{ wakeAt: number; resolve: () => void }> = [];
      const now = () => time;
      const sleep = (ms: number) =>
        new Promise<void>((resolve) => {
          queue.push({ wakeAt: time + ms, resolve });
        });
      const advanceAll = async (maxSteps = 500) => {
        for (let step = 0; step < maxSteps; step += 1) {
          await Promise.resolve();
          await Promise.resolve();
          if (queue.length === 0) break;
          queue.sort((a, b) => a.wakeAt - b.wakeAt);
          const next = queue.shift()!;
          time = Math.max(time, next.wakeAt);
          next.resolve();
        }
      };
      return { now, sleep, advanceAll };
    };

    const map = new Map<string, string>();
    const storage: StorageLike = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => {
        map.delete(k);
      },
    };

    const clock = createFakeClock();
    let activeCount = 0;
    let maxConcurrent = 0;
    const order: string[] = [];

    const runWork = (label: string) =>
      withStorageLeaseLock(
        storage,
        async () => {
          activeCount += 1;
          maxConcurrent = Math.max(maxConcurrent, activeCount);
          order.push(`${label}:start`);
          await clock.sleep(100);
          order.push(`${label}:end`);
          activeCount -= 1;
        },
        {
          leaseMs: 1_000,
          settleMs: 25,
          retryMs: 50,
          jitterMs: 0,
          timeoutMs: 2_000,
          now: clock.now,
          sleep: clock.sleep,
          nextOwnerId: () => `owner-${label}`,
        },
      );

    const pending = Promise.all([runWork("A"), runWork("B")]);
    await clock.advanceAll();
    const [okA, okB] = await pending;
    expect(okA).toBe(true);
    expect(okB).toBe(true);
    expect(maxConcurrent).toBe(1);
    expect(order[0].endsWith(":start")).toBe(true);
    expect(order[1].endsWith(":end")).toBe(true);
    expect(order[2].endsWith(":start")).toBe(true);
    expect(order[3].endsWith(":end")).toBe(true);
    expect(map.has(FOCUS_COMPLETE_LOCK_STORAGE_KEY)).toBe(false);

    // A tab suspended across sleep(settleMs) past expiresAt must NOT enter work() with an expired lease.
    let suspendedTime = 2_000_000;
    const expiredWork = vi.fn(async () => undefined);
    const suspendedAcquired = await withStorageLeaseLock(storage, expiredWork, {
      leaseMs: 15_000,
      settleMs: 25,
      retryMs: 50,
      jitterMs: 0,
      timeoutMs: 20_000,
      now: () => suspendedTime,
      sleep: async () => {
        // Simulate browser suspension past leaseMs AND past deadline during settle sleep.
        suspendedTime += 25_000;
      },
      nextOwnerId: () => "owner-suspended",
    });
    expect(suspendedAcquired).toBe(false);
    expect(expiredWork).not.toHaveBeenCalled();

    // Acquiring after settle synchronously renews expiresAt so work() starts with a full lease window.
    map.clear();
    let renewTime = 3_000_000;
    let observedExpiresAt = 0;
    const renewed = await withStorageLeaseLock(
      storage,
      async () => {
        const stored = JSON.parse(map.get(FOCUS_COMPLETE_LOCK_STORAGE_KEY)!) as { expiresAt: number };
        observedExpiresAt = stored.expiresAt;
      },
      {
        leaseMs: 15_000,
        settleMs: 25,
        retryMs: 50,
        jitterMs: 0,
        timeoutMs: 20_000,
        now: () => renewTime,
        sleep: async () => {
          renewTime += 10_000; // Still unexpired (5s left), should renew back to renewTime + 15_000.
        },
        nextOwnerId: () => "owner-renew",
      },
    );
    expect(renewed).toBe(true);
    expect(observedExpiresAt).toBe(3_010_000 + 15_000);
    expect(map.has(FOCUS_COMPLETE_LOCK_STORAGE_KEY)).toBe(false);

    // Reclaims an expired lease left behind by a crashed tab and releases on error.
    const errClock = createFakeClock(4_000_000);
    map.set(FOCUS_COMPLETE_LOCK_STORAGE_KEY, JSON.stringify({ owner: "crashed-tab", expiresAt: errClock.now() - 1000 }));
    const errPromise = withStorageLeaseLock(
      storage,
      async () => {
        throw new Error("boom");
      },
      {
        leaseMs: 500,
        settleMs: 10,
        retryMs: 10,
        jitterMs: 0,
        timeoutMs: 500,
        now: errClock.now,
        sleep: errClock.sleep,
        nextOwnerId: () => "owner-recover",
      },
    );
    errPromise.catch(() => undefined);
    await errClock.advanceAll();
    await expect(errPromise).rejects.toThrow("boom");
    expect(map.has(FOCUS_COMPLETE_LOCK_STORAGE_KEY)).toBe(false);

    // Returns false without running work if another live tab holds an unexpired lease past timeoutMs.
    const liveClock = createFakeClock(5_000_000);
    map.set(FOCUS_COMPLETE_LOCK_STORAGE_KEY, JSON.stringify({ owner: "live-tab", expiresAt: liveClock.now() + 60_000 }));
    const blockedWork = vi.fn(async () => undefined);
    const blockedPromise = withStorageLeaseLock(storage, blockedWork, {
      leaseMs: 500,
      settleMs: 10,
      retryMs: 25,
      jitterMs: 0,
      timeoutMs: 100,
      now: liveClock.now,
      sleep: liveClock.sleep,
      nextOwnerId: () => "owner-blocked",
    });
    await liveClock.advanceAll();
    expect(await blockedPromise).toBe(false);
    expect(blockedWork).not.toHaveBeenCalled();

    // Falls back gracefully when storage throws (e.g. restricted browsing context).
    const throwingStorage: StorageLike = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
      removeItem: () => undefined,
    };
    const fallbackWork = vi.fn(async () => undefined);
    expect(await withStorageLeaseLock(throwingStorage, fallbackWork)).toBe(true);
    expect(fallbackWork).toHaveBeenCalledOnce();
  });

  it("reconciles completion storage, post-save write guards, in-flight echo suppression, and storageArea filtering", () => {
    const nowMs = 1_700_000_000_000 + 600_000;
    const rawRun1 = serializeFocusSession("owner", baseSession);
    const shortBreakSession: ActiveFocusSession = {
      ...baseSession,
      runId: "run-break",
      preset: "short_break",
      mode: "break",
      totalSeconds: 300,
      remainingSeconds: 300,
      running: false,
      startedAt: null,
      endsAtMs: null,
    };
    const rawBreak = serializeFocusSession("owner", shortBreakSession);
    const rawOtherTenant = serializeFocusSession("guest:new", { ...baseSession, runId: "run-guest" });

    const run1Completed: CompletedFocusRunRecord = {
      scope: "owner",
      runId: "run-1",
      mode: "focus",
      taskId: "task-1",
      addedMinutes: 25,
      taskTotalFocusMinutes: 50,
      completedAt: "2026-06-15T10:25:00.000Z",
      completedAtMs: nowMs,
    };
    const rawCompletedRun1 = serializeCompletedRunsState(recordCompletedRun(null, run1Completed));
    const rawCompletedOtherTenant = serializeCompletedRunsState(
      recordCompletedRun(null, { ...run1Completed, scope: "guest:new", runId: "run-guest" }),
    );

    // 1. Unsaved active run -> proceed (POST inside lock; pause + alert on !acquired timeout without deleting storage).
    expect(reconcileCompletionStorage(rawRun1, null, "owner", "run-1", true, nowMs, 5)).toEqual({
      kind: "proceed",
      completedState: null,
    });
    // Restricted storage where snapshot was never persisted -> still proceed.
    expect(reconcileCompletionStorage(null, null, "owner", "run-1", false, nowMs, 5)).toEqual({
      kind: "proceed",
      completedState: null,
    });

    // 2. External dismissal or logout cleared localStorage while waiting on lock (hadPersistedSnapshot captured upfront).
    expect(reconcileCompletionStorage(null, null, "owner", "run-1", true, nowMs, 5)).toEqual({
      kind: "external_sync",
      completedRecordToApply: null,
      nextSession: null,
      nextLastPersistedRaw: null,
      removeStoredActive: false,
    });

    // 3. Another tab completed run-1 and transitioned to short_break -> apply stats and sync to short_break.
    const syncedBreak = reconcileCompletionStorage(rawBreak, rawCompletedRun1, "owner", "run-1", true, nowMs, 9);
    expect(syncedBreak).toMatchObject({
      kind: "external_sync",
      completedRecordToApply: run1Completed,
      nextLastPersistedRaw: rawBreak,
      removeStoredActive: false,
      nextSession: { instanceId: 9, runId: "run-break", preset: "short_break" },
    });

    // 4. Another tab completed run-1 after dismissing mid-save, leaving stale run-1 in storage -> clear, never resurrect 00:00.
    expect(reconcileCompletionStorage(rawRun1, rawCompletedRun1, "owner", "run-1", true, nowMs, 9)).toEqual({
      kind: "external_sync",
      completedRecordToApply: run1Completed,
      nextSession: null,
      nextLastPersistedRaw: null,
      removeStoredActive: true,
    });

    // 5. Cross-tenant switch detected in either active or completed storage -> tenant_switched (halts stale tab).
    expect(reconcileCompletionStorage(rawOtherTenant, null, "owner", "run-1", true, nowMs, 9)).toEqual({
      kind: "tenant_switched",
    });
    expect(reconcileCompletionStorage(rawRun1, rawCompletedOtherTenant, "owner", "run-1", true, nowMs, 9)).toEqual({
      kind: "tenant_switched",
    });

    // 6. Post-POST write guard prevents leaking old tenant records after logout or tenant switch mid-request.
    expect(shouldAbortPostSaveStorageWrite(rawRun1, null, "owner", true)).toBe("ok");
    expect(shouldAbortPostSaveStorageWrite(null, null, "owner", false)).toBe("ok");
    expect(shouldAbortPostSaveStorageWrite(null, null, "owner", true)).toBe("cleared_in_flight");
    expect(shouldAbortPostSaveStorageWrite(rawOtherTenant, null, "owner", true)).toBe("tenant_switched");
    expect(shouldAbortPostSaveStorageWrite(null, rawCompletedOtherTenant, "owner", true)).toBe("tenant_switched");

    // 7. Same-runId echo suppression keeps completingInstanceId intact while allowing dismissals and new runs through.
    const echoPaused: ActiveFocusSession = { ...baseSession, instanceId: 0, running: false, remainingSeconds: 0, endsAtMs: null };
    expect(shouldIgnoreInFlightRunEcho(1, baseSession, echoPaused)).toBe(true);
    expect(shouldIgnoreInFlightRunEcho(null, baseSession, echoPaused)).toBe(false);
    expect(shouldIgnoreInFlightRunEcho(2, baseSession, echoPaused)).toBe(false);
    expect(shouldIgnoreInFlightRunEcho(1, baseSession, null)).toBe(false);
    expect(shouldIgnoreInFlightRunEcho(1, baseSession, shortBreakSession)).toBe(false);

    // 8. StorageEvent area filtering rejects non-localStorage events even when localStorage itself is unavailable.
    const fakeLocal = {} as Storage;
    const fakeSession = {} as Storage;
    expect(isLocalStorageEvent(fakeLocal, fakeLocal)).toBe(true);
    expect(isLocalStorageEvent(null, fakeLocal)).toBe(true);
    expect(isLocalStorageEvent(null, null)).toBe(true);
    expect(isLocalStorageEvent(fakeSession, fakeLocal)).toBe(false);
    expect(isLocalStorageEvent(fakeSession, null)).toBe(false);
  });

  it("preserves instanceId and runId on pause/resume, allocates fresh ids on restart/reset, and detaches deleted tasks", () => {
    let id = 10;
    const nextId = () => ++id;
    let runSeq = 1;
    const nextRun = () => `run-${++runSeq}`;

    const paused: ActiveFocusSession = { ...baseSession, running: false, remainingSeconds: 400, endsAtMs: null };
    const resumed = resumeFocusSession(paused, 1_700_000_500_000, nextId, nextRun);
    expect(resumed).toMatchObject({
      instanceId: 1,
      runId: "run-1",
      running: true,
      remainingSeconds: 400,
      startedAt: baseSession.startedAt,
      endsAtMs: 1_700_000_900_000,
    });

    const finished: ActiveFocusSession = { ...baseSession, running: false, remainingSeconds: 0, endsAtMs: null };
    const restarted = resumeFocusSession(finished, 1_700_001_000_000, nextId, nextRun);
    expect(restarted).toMatchObject({
      instanceId: 11,
      runId: "run-2",
      running: true,
      remainingSeconds: 1500,
      startedAt: new Date(1_700_001_000_000).toISOString(),
      endsAtMs: 1_700_002_500_000,
    });

    const resetState = resetFocusSession(baseSession, nextRun);
    expect(resetState).toMatchObject({
      instanceId: 1,
      runId: "run-3",
      remainingSeconds: 1500,
      running: false,
      startedAt: null,
      endsAtMs: null,
    });
    expect(resetFocusSession(null, nextRun)).toBeNull();

    expect(detachFocusTask(baseSession, "other-task")).toBe(baseSession);
    expect(detachFocusTask(baseSession, "task-1")).toMatchObject({ taskId: null, taskTitle: null, remainingSeconds: 1200 });

    const listener = vi.fn();
    const unsubscribe = onClearStoredFocusSession(listener);
    clearStoredFocusSession();
    expect(listener).toHaveBeenCalledOnce();
    unsubscribe();
    clearStoredFocusSession();
    expect(listener).toHaveBeenCalledOnce();
  });

  it("clamps, cycles, and persists floating timer coordinates inside viewport bounds", () => {
    expect(clampTimerPosition(-50, -20, 320, 180, 1280, 720)).toEqual({ x: 16, y: 16 });
    expect(clampTimerPosition(2000, 1500, 320, 180, 1280, 720)).toEqual({ x: 944, y: 524 });
    expect(clampTimerPosition(400.4, 250.6, 320, 180, 1280, 720)).toEqual({ x: 400, y: 251 });
    expect(clampTimerPosition(Number.NaN, Number.POSITIVE_INFINITY, 320, 180, 1280, 720)).toEqual({ x: 16, y: 16 });
    // Narrow viewport still stays anchored safely at the margin.
    expect(clampTimerPosition(100, 100, 320, 180, 300, 160)).toEqual({ x: 16, y: 16 });

    // Cycling visits all 4 distinct corners around a spacious viewport.
    const c1 = nextTimerCornerPosition({ x: 944, y: 524 }, 320, 180, 1280, 720);
    const c2 = nextTimerCornerPosition(c1, 320, 180, 1280, 720);
    const c3 = nextTimerCornerPosition(c2, 320, 180, 1280, 720);
    const c4 = nextTimerCornerPosition(c3, 320, 180, 1280, 720);
    expect([c1, c2, c3, c4]).toEqual([
      { x: 944, y: 16 },
      { x: 16, y: 16 },
      { x: 16, y: 524 },
      { x: 944, y: 524 },
    ]);

    // Narrow mobile viewport (right === left) alternates cleanly between bottom and top without stalling.
    const narrowTop = nextTimerCornerPosition({ x: 16, y: 444 }, 320, 180, 352, 640);
    const narrowBottom = nextTimerCornerPosition(narrowTop, 320, 180, 352, 640);
    expect(narrowTop).toEqual({ x: 16, y: 16 });
    expect(narrowBottom).toEqual({ x: 16, y: 444 });

    // Short landscape viewport (bottom === top) alternates cleanly between right and left without stalling.
    const shortLeft = nextTimerCornerPosition({ x: 944, y: 16 }, 320, 180, 1280, 200);
    const shortRight = nextTimerCornerPosition(shortLeft, 320, 180, 1280, 200);
    expect(shortLeft).toEqual({ x: 16, y: 16 });
    expect(shortRight).toEqual({ x: 944, y: 16 });

    // Tiny viewport where all corners collapse returns the single safe origin cleanly.
    expect(nextTimerCornerPosition({ x: 16, y: 16 }, 320, 180, 300, 160)).toEqual({ x: 16, y: 16 });

    const raw = serializeTimerPosition({ x: 120.7, y: 84.2 });
    expect(parseStoredTimerPosition(raw)).toEqual({ x: 121, y: 84 });
    expect(parseStoredTimerPosition(null)).toBeNull();
    expect(parseStoredTimerPosition("{broken")).toBeNull();
    expect(parseStoredTimerPosition(JSON.stringify({ x: "10", y: 20 }))).toBeNull();
  });

  it("retries unlinked on 400 linkedItemMissing, clears displayTaskTitle, and rethrows other errors", async () => {
    const okPost = vi.fn(async (taskId: string | null) => ({ id: "s1", taskId }));
    const okResult = await saveFocusWithDeletedTaskFallback({ id: "task-1", title: "Write docs" }, okPost);
    expect(okPost).toHaveBeenCalledTimes(1);
    expect(okPost).toHaveBeenCalledWith("task-1");
    expect(okResult).toEqual({ saved: { id: "s1", taskId: "task-1" }, linkedTaskDeleted: false, displayTaskTitle: "Write docs" });

    const fallbackPost = vi
      .fn<(taskId: string | null) => Promise<{ id: string; taskId: string | null }>>()
      .mockRejectedValueOnce(new ApiError("A linked item does not exist", 400, "linkedItemMissing"))
      .mockResolvedValueOnce({ id: "s2", taskId: null });
    const fallbackResult = await saveFocusWithDeletedTaskFallback({ id: "task-1", title: "Write docs" }, fallbackPost);
    expect(fallbackPost.mock.calls).toEqual([["task-1"], [null]]);
    expect(fallbackResult).toEqual({ saved: { id: "s2", taskId: null }, linkedTaskDeleted: true, displayTaskTitle: null });

    // Does not retry when taskId is already null or when the error is not 400 linkedItemMissing.
    const unlinkedPost = vi.fn(async () => {
      throw new ApiError("A linked item does not exist", 400, "linkedItemMissing");
    });
    await expect(saveFocusWithDeletedTaskFallback({ id: null, title: null }, unlinkedPost)).rejects.toThrow(ApiError);
    expect(unlinkedPost).toHaveBeenCalledTimes(1);

    const otherApiErrPost = vi.fn(async () => {
      throw new ApiError("Validation failed", 400, "invalidInput");
    });
    await expect(saveFocusWithDeletedTaskFallback({ id: "task-1", title: "Write docs" }, otherApiErrPost)).rejects.toThrow(
      "Validation failed",
    );
    expect(otherApiErrPost).toHaveBeenCalledTimes(1);

    const serverErrPost = vi.fn(async () => {
      throw new ApiError("Server error", 500, "linkedItemMissing");
    });
    await expect(saveFocusWithDeletedTaskFallback({ id: "task-1", title: "Write docs" }, serverErrPost)).rejects.toThrow(
      "Server error",
    );
    expect(serverErrPost).toHaveBeenCalledTimes(1);

    const retryFailPost = vi
      .fn<(taskId: string | null) => Promise<{ id: string }>>()
      .mockRejectedValueOnce(new ApiError("Missing", 400, "linkedItemMissing"))
      .mockRejectedValueOnce(new ApiError("Limit reached", 429, "guestLimit"));
    await expect(saveFocusWithDeletedTaskFallback({ id: "task-1", title: "Write docs" }, retryFailPost)).rejects.toThrow(
      "Limit reached",
    );
    expect(retryFailPost.mock.calls).toEqual([["task-1"], [null]]);
  });

  it("transitions to the next preset without re-attaching a task detached in flight or deleted externally", () => {
    // Normal focus -> short_break keeps the linked task.
    const nextBreak = transitionAfterFocusComplete(baseSession, 1, "focus", false, 2);
    expect(nextBreak).toMatchObject({
      instanceId: 2,
      taskId: "task-1",
      taskTitle: "Write docs",
      preset: "short_break",
      mode: "break",
      totalSeconds: 300,
      remainingSeconds: 300,
      running: false,
      startedAt: null,
      endsAtMs: null,
    });

    // Break -> focus flips back to 25m focus.
    const nextFocus = transitionAfterFocusComplete(nextBreak, 2, "break", false, 3);
    expect(nextFocus).toMatchObject({
      instanceId: 3,
      taskId: "task-1",
      taskTitle: "Write docs",
      preset: "focus",
      mode: "focus",
      totalSeconds: 1500,
      remainingSeconds: 1500,
    });

    // If detachFocusTask cleared taskId/taskTitle while POST /api/focus was in flight, follow-up break stays detached.
    const detachedInFlight = detachFocusTask(baseSession, "task-1");
    expect(detachedInFlight?.instanceId).toBe(1);
    const afterInFlightDetach = transitionAfterFocusComplete(detachedInFlight, 1, "focus", false, 4);
    expect(afterInFlightDetach).toMatchObject({
      instanceId: 4,
      taskId: null,
      taskTitle: null,
      preset: "short_break",
      mode: "break",
    });

    // If linkedTaskDeleted is true (external deletion retry), follow-up break clears taskId/taskTitle even if prev still had it.
    const afterExternalDelete = transitionAfterFocusComplete(baseSession, 1, "focus", true, 5);
    expect(afterExternalDelete).toMatchObject({
      instanceId: 5,
      taskId: null,
      taskTitle: null,
      preset: "short_break",
    });

    // Does not overwrite a dismissed session or a newer timer instance.
    expect(transitionAfterFocusComplete(null, 1, "focus", false, 6)).toBeNull();
    const switched = { ...baseSession, instanceId: 9, taskId: "task-2", taskTitle: "Other" };
    expect(transitionAfterFocusComplete(switched, 1, "focus", false, 7)).toBe(switched);
  });
});

describe("inbox dual-bucket cursor state helpers", () => {
  const mkItem = (id: string, createdAt: string, processed: boolean): InboxItemView => ({
    id,
    content: `item ${id}`,
    source: "text",
    processed,
    createdAt,
  });

  it("merges sorted pages without skipping items after converting an older unprocessed item and keeps exact totals", () => {
    const p1 = mkItem("p1", "2026-06-05T10:00:00.000Z", true);
    const p2 = mkItem("p2", "2026-06-04T10:00:00.000Z", true);
    const p3 = mkItem("p3", "2026-06-03T10:00:00.000Z", true);
    const uOld = mkItem("u-old", "2026-01-01T10:00:00.000Z", false);
    const uNew = mkItem("u-new", "2026-06-06T10:00:00.000Z", false);

    let state: InboxListState = {
      items: mergeSortedInbox([], [p1, p2, uOld]),
      totalUnprocessed: 520,
      totalProcessed: 3,
      hasMoreUnprocessed: true,
      hasMoreProcessed: true,
      unprocessedCursor: { createdAt: uOld.createdAt, id: uOld.id },
      processedCursor: { createdAt: p2.createdAt, id: p2.id },
    };

    // Capturing increments true totalUnprocessed from 520 -> 521 (never overwritten by loaded item length).
    state = applyInboxCapture(state, uNew);
    expect(state.totalUnprocessed).toBe(521);
    expect(state.items[0].id).toBe("u-new");

    // Converting uOld decrements totalUnprocessed, increments totalProcessed, and leaves processedCursor at p2.
    state = applyInboxConvert(state, { ...uOld, processed: true });
    expect(state.totalUnprocessed).toBe(520);
    expect(state.totalProcessed).toBe(4);
    expect(state.processedCursor).toEqual({ createdAt: p2.createdAt, id: p2.id });

    // Loading older processed page after cursor p2 merges p3 cleanly and keeps createdAt DESC order in All.
    state = applyInboxPage(state, "processed", [p3, { ...uOld, processed: true }], 2);
    expect(state.hasMoreProcessed).toBe(false);
    expect(state.items.map((item) => item.id)).toEqual(["u-new", "p1", "p2", "p3", "u-old"]);

    // Deleting processed vs unprocessed updates the right bucket total.
    state = applyInboxDelete(state, p3);
    expect(state.totalProcessed).toBe(3);
    expect(state.totalUnprocessed).toBe(520);
    state = applyInboxDelete(state, uNew);
    expect(state.totalUnprocessed).toBe(519);
  });
});

describe("createSpeechController", () => {
  class FakeRecognition implements SpeechRecognitionLike {
    static instances: FakeRecognition[] = [];
    lang = "";
    continuous = false;
    interimResults = false;
    onresult: ((event: SpeechRecognitionEventLike) => void) | null = null;
    onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null = null;
    onend: (() => void) | null = null;
    aborted = false;
    started = false;

    constructor() {
      FakeRecognition.instances.push(this);
    }
    start() {
      this.started = true;
    }
    stop() {
      this.onend?.();
    }
    abort() {
      this.aborted = true;
    }
  }

  function setup() {
    FakeRecognition.instances = [];
    let listening = false;
    let interim = "";
    let error: SpeechErrorKind = null;
    const finals: string[] = [];

    const controller = createSpeechController(() => FakeRecognition, {
      onListeningChange: (v) => (listening = v),
      onInterimChange: (v) => (interim = v),
      onFinalTranscript: (v) => finals.push(v),
      onErrorChange: (v) => (error = v),
    });

    return {
      controller,
      getState: () => ({ listening, interim, error, finals }),
    };
  }

  it("commits pending interim speech on manual stop or onend, while commitInterim: false discards it cleanly", () => {
    const { controller, getState } = setup();
    expect(controller.start("ar-SA")).toBe(true);
    const first = FakeRecognition.instances[0];
    expect(first.lang).toBe("ar-SA");
    expect(getState().listening).toBe(true);

    const savedOnResult = first.onresult;
    savedOnResult?.({
      resultIndex: 0,
      results: [{ isFinal: false, 0: { transcript: "مرحبا" } }],
    });
    expect(getState().interim).toBe("مرحبا");

    // Manual Stop commits unfinalized interim speech so clicking "Stop voice" never loses words.
    controller.stop();
    expect(first.aborted).toBe(true);
    expect(first.onresult).toBeNull();
    expect(first.onend).toBeNull();
    expect(getState().listening).toBe(false);
    expect(getState().interim).toBe("");
    expect(getState().finals).toEqual(["مرحبا"]);

    // Even if a stale cached callback fires asynchronously after stop, it is ignored.
    savedOnResult?.({
      resultIndex: 0,
      results: [{ isFinal: true, 0: { transcript: "stale text" } }],
    });
    expect(getState().finals).toEqual(["مرحبا"]);

    // Stopping with commitInterim: false (e.g., submitCapture already folded interimText or unmount) does not double-commit.
    controller.start("en-US");
    const second = FakeRecognition.instances[1];
    second.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: false, 0: { transcript: "already folded" } }],
    });
    controller.stop({ commitInterim: false });
    expect(getState().finals).toEqual(["مرحبا"]);

    // Browser-initiated onend with pending interim commits the unspoken remainder.
    controller.start("en-US");
    const third = FakeRecognition.instances[2];
    third.onresult?.({
      resultIndex: 0,
      results: [{ isFinal: false, 0: { transcript: "tail phrase" } }],
    });
    third.onend?.();
    expect(getState().finals).toEqual(["مرحبا", "tail phrase"]);
  });

  it("ignores stale onend events from an older instance after a rapid restart", () => {
    const { controller, getState } = setup();
    controller.start("en-US");
    const first = FakeRecognition.instances[0];
    const staleOnEnd = first.onend;

    controller.stop();
    controller.start("en-US");
    const second = FakeRecognition.instances[1];
    expect(getState().listening).toBe(true);
    expect(controller.isActive()).toBe(true);

    // Fire the old instance's cached onend handler; second instance must stay active.
    staleOnEnd?.();
    expect(getState().listening).toBe(true);
    expect(controller.isActive()).toBe(true);

    // Real onend on second instance stops cleanly.
    second.onend?.();
    expect(getState().listening).toBe(false);
    expect(controller.isActive()).toBe(false);
  });

  it("maps permission denial to 'denied' and handles unsupported browsers gracefully", () => {
    const { controller, getState } = setup();
    controller.start("en-US");
    FakeRecognition.instances[0].onerror?.({ error: "not-allowed" });
    expect(getState().error).toBe("denied");
    expect(getState().listening).toBe(false);

    const unsupported = createSpeechController(() => null, {
      onListeningChange: vi.fn(),
      onInterimChange: vi.fn(),
      onFinalTranscript: vi.fn(),
      onErrorChange: vi.fn(),
    });
    expect(unsupported.start("en-US")).toBe(false);
  });
});
