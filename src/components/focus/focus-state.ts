import { ApiError } from "@/lib/client-api";
import { toDateInTimeZone } from "@/lib/date";

export type FocusPreset = "focus" | "short_break" | "long_break" | "quick_1m";
export type FocusMode = "focus" | "break";

export const FOCUS_PRESETS: Record<FocusPreset, { minutes: number; mode: FocusMode }> = {
  focus: { minutes: 25, mode: "focus" },
  short_break: { minutes: 5, mode: "break" },
  long_break: { minutes: 15, mode: "break" },
  quick_1m: { minutes: 1, mode: "focus" },
};

export const FOCUS_SESSION_STORAGE_KEY = "lifeos.focus.active";
export const FOCUS_COMPLETED_RUN_STORAGE_KEY = "lifeos.focus.lastCompleted";
export const FOCUS_COMPLETE_LOCK_STORAGE_KEY = "lifeos.focus.complete.lock";
export const FOCUS_POSITION_STORAGE_KEY = "lifeos.focus.position";

export const TIMER_VIEWPORT_MARGIN = 16;
export const MAX_COMPLETED_RUN_HISTORY = 50;

export type ActiveFocusSession = {
  instanceId: number;
  /** Stable identifier for this started focus run, persisted across tabs/restarts to prevent double-saving. */
  runId: string;
  taskId: string | null;
  taskTitle: string | null;
  preset: FocusPreset;
  mode: FocusMode;
  totalSeconds: number;
  remainingSeconds: number;
  running: boolean;
  startedAt: string | null;
  /** Wall-clock epoch ms when the current running countdown reaches 0. */
  endsAtMs: number | null;
};

type StoredFocusEnvelope = {
  scope: string;
  session: Omit<ActiveFocusSession, "instanceId">;
};

export type CompletedFocusRunRecord = {
  scope: string;
  runId: string;
  mode: FocusMode;
  taskId: string | null;
  addedMinutes: number;
  taskTotalFocusMinutes: number | null;
  completedAt: string;
  completedAtMs: number;
};

export type CompletedRunsState = {
  scope: string;
  latest: CompletedFocusRunRecord;
  recentRunIds: string[];
};

export type ParsedCompletedRunsResult = {
  state: CompletedRunsState | null;
  invalidOrMismatched: boolean;
};

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type TimerPosition = {
  x: number;
  y: number;
};

let fallbackRunSeq = 0;

export function generateFocusRunId(nowMs: number = Date.now()): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  fallbackRunSeq += 1;
  return `focus-${nowMs.toString(36)}-${fallbackRunSeq.toString(36)}`;
}

export function resolveFocusStorageScope(tenantId: string | null, ownerTenant: string): string | null {
  if (tenantId === null) return null;
  return tenantId === ownerTenant ? "owner" : `guest:${tenantId}`;
}

export function effectiveFocusScope(pathname: string, storageScope: string | null, loggedOut: boolean): string | null {
  if (loggedOut || pathname === "/login") return null;
  return storageScope;
}

/**
 * Returns true when browser-stored tenant focus data must be cleared on mount:
 * only when there is no authenticated server session (`storageScope === null`, e.g. expired guest on `/login`).
 * Explicit logout clears storage synchronously in `clearStoredFocusSession()`, whereas a stale background tab
 * halted on cross-tenant detection retains its old non-null `storageScope` and must NOT wipe the new tenant's storage.
 */
export function shouldClearStoredFocusOnMount(storageScope: string | null): boolean {
  return storageScope === null;
}

export function shouldPersistFocusSession(
  effectiveScope: string | null,
  hydratedScope: string | null,
  saving: boolean = false,
): boolean {
  return Boolean(effectiveScope && hydratedScope === effectiveScope && !saving);
}

export function resumeFocusSession(
  prev: ActiveFocusSession | null,
  nowMs: number,
  nextInstanceId: () => number,
  nextRunId: () => string = () => generateFocusRunId(nowMs),
): ActiveFocusSession | null {
  if (!prev || prev.running) return prev;
  const restarting = prev.remainingSeconds <= 0;
  const startingFresh = restarting || !prev.startedAt;
  const remaining = restarting ? prev.totalSeconds : prev.remainingSeconds;
  const instanceId = restarting ? nextInstanceId() : prev.instanceId;
  return {
    ...prev,
    instanceId,
    runId: startingFresh ? nextRunId() : prev.runId,
    remainingSeconds: remaining,
    running: true,
    startedAt: startingFresh ? new Date(nowMs).toISOString() : prev.startedAt,
    endsAtMs: nowMs + remaining * 1000,
  };
}

export function resetFocusSession(
  prev: ActiveFocusSession | null,
  nextRunId: () => string = generateFocusRunId,
): ActiveFocusSession | null {
  if (!prev) return null;
  return {
    ...prev,
    runId: nextRunId(),
    remainingSeconds: prev.totalSeconds,
    running: false,
    startedAt: null,
    endsAtMs: null,
  };
}

export function detachFocusTask(prev: ActiveFocusSession | null, deletedTaskId: string): ActiveFocusSession | null {
  if (!prev || prev.taskId !== deletedTaskId) return prev;
  return { ...prev, taskId: null, taskTitle: null };
}

export async function saveFocusWithDeletedTaskFallback<T>(
  task: { id: string | null; title: string | null },
  postSession: (taskId: string | null) => Promise<T>,
): Promise<{ saved: T; linkedTaskDeleted: boolean; displayTaskTitle: string | null }> {
  try {
    return { saved: await postSession(task.id), linkedTaskDeleted: false, displayTaskTitle: task.title };
  } catch (cause) {
    // If the linked task was deleted while timing (e.g. in another tab or MCP), save unlinked instead of losing time.
    if (task.id && cause instanceof ApiError && cause.status === 400 && cause.code === "linkedItemMissing") {
      return { saved: await postSession(null), linkedTaskDeleted: true, displayTaskTitle: null };
    }
    throw cause;
  }
}

export function transitionAfterFocusComplete(
  prev: ActiveFocusSession | null,
  completingId: number,
  completedMode: FocusMode,
  linkedTaskDeleted: boolean,
  nextInstanceId: number,
  nextRunId: string = generateFocusRunId(),
): ActiveFocusSession | null {
  if (!prev || prev.instanceId !== completingId) return prev;
  const nextPreset: FocusPreset = completedMode === "focus" ? "short_break" : "focus";
  const nextConfig = FOCUS_PRESETS[nextPreset];
  return {
    instanceId: nextInstanceId,
    runId: nextRunId,
    taskId: linkedTaskDeleted ? null : prev.taskId,
    taskTitle: linkedTaskDeleted ? null : prev.taskTitle,
    preset: nextPreset,
    mode: nextConfig.mode,
    totalSeconds: nextConfig.minutes * 60,
    remainingSeconds: nextConfig.minutes * 60,
    running: false,
    startedAt: null,
    endsAtMs: null,
  };
}

export function isValidFocusPreset(value: unknown): value is FocusPreset {
  return typeof value === "string" && value in FOCUS_PRESETS;
}

export function formatClock(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function computeFocusDurationMinutes(totalSeconds: number, remainingSeconds: number, early: boolean): number {
  const safeTotal = Number.isFinite(totalSeconds) && totalSeconds > 0 ? totalSeconds : 60;
  const safeRemaining = Number.isFinite(remainingSeconds) ? Math.min(safeTotal, Math.max(0, remainingSeconds)) : 0;
  const elapsedSeconds = early ? Math.max(0, safeTotal - safeRemaining) : safeTotal;
  return Math.max(1, Math.round(elapsedSeconds / 60));
}

/**
 * Computes the accurate completion timestamp for a focus session.
 * When a timer expired while the tab was closed, credits completion to `expiredAtMs` (bounded to `[startedAt, now]`)
 * instead of whenever the user happened to reopen the browser.
 */
export function resolveFocusCompletedAt(
  nowMs: number,
  startedAtIso: string,
  early: boolean,
  expiredAtMs?: number | null,
): string {
  if (early || typeof expiredAtMs !== "number" || !Number.isFinite(expiredAtMs)) {
    return new Date(nowMs).toISOString();
  }
  const startedMs = Date.parse(startedAtIso);
  const bounded = Number.isFinite(startedMs) ? Math.max(startedMs, Math.min(nowMs, expiredAtMs)) : Math.min(nowMs, expiredAtMs);
  return new Date(bounded).toISOString();
}

/**
 * Returns true if a completed session should increment today's focus total in the active timezone.
 * Sessions that expired on a previous local day while the tab was closed still save to history
 * and task totals, without inflating today's focus counter.
 */
export function countsTowardTodayFocus(
  mode: FocusMode,
  completedAtIso: string,
  nowMs: number,
  timeZone?: string,
): boolean {
  if (mode !== "focus") return false;
  const completedMs = Date.parse(completedAtIso);
  if (!Number.isFinite(completedMs)) return false;
  return toDateInTimeZone(new Date(completedMs), timeZone) === toDateInTimeZone(new Date(nowMs), timeZone);
}

export function serializeFocusSession(scope: string, session: ActiveFocusSession): string {
  const { instanceId: _instanceId, ...rest } = session;
  // While running, remainingSeconds is always derived from endsAtMs on hydration;
  // keeping it constant avoids writing to localStorage (and firing cross-tab storage events) on every 1s tick.
  const normalized = rest.running ? { ...rest, remainingSeconds: rest.totalSeconds } : rest;
  const payload: StoredFocusEnvelope = { scope, session: normalized };
  return JSON.stringify(payload);
}

/**
 * Reads the persisted focus snapshot from `localStorage`, falling back to legacy `sessionStorage`
 * so an active timer started before upgrading to localStorage persistence is preserved seamlessly.
 */
export function readStoredFocusRaw(
  primary: StorageLike | null,
  legacy: StorageLike | null,
): { raw: string | null; migratedFromLegacy: boolean } {
  try {
    const fromPrimary = primary?.getItem(FOCUS_SESSION_STORAGE_KEY) ?? null;
    if (fromPrimary) return { raw: fromPrimary, migratedFromLegacy: false };
  } catch {
    // Non-fatal
  }
  try {
    const fromLegacy = legacy?.getItem(FOCUS_SESSION_STORAGE_KEY) ?? null;
    if (fromLegacy) return { raw: fromLegacy, migratedFromLegacy: true };
  } catch {
    // Non-fatal
  }
  return { raw: null, migratedFromLegacy: false };
}

function parseSingleCompletedRecord(
  candidate: unknown,
  expectedScope: string,
): CompletedFocusRunRecord | null {
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null;
  const parsed = candidate as Partial<CompletedFocusRunRecord>;
  if (parsed.scope !== expectedScope || typeof parsed.runId !== "string" || !parsed.runId) return null;
  if (parsed.mode !== "focus" && parsed.mode !== "break") return null;
  if (typeof parsed.addedMinutes !== "number" || !Number.isFinite(parsed.addedMinutes)) return null;
  if (typeof parsed.completedAtMs !== "number" || !Number.isFinite(parsed.completedAtMs)) return null;
  const completedAt =
    typeof parsed.completedAt === "string" && Number.isFinite(Date.parse(parsed.completedAt))
      ? parsed.completedAt
      : new Date(parsed.completedAtMs).toISOString();
  return {
    scope: parsed.scope,
    runId: parsed.runId,
    mode: parsed.mode,
    taskId: typeof parsed.taskId === "string" ? parsed.taskId : null,
    addedMinutes: parsed.addedMinutes,
    taskTotalFocusMinutes:
      typeof parsed.taskTotalFocusMinutes === "number" && Number.isFinite(parsed.taskTotalFocusMinutes)
        ? parsed.taskTotalFocusMinutes
        : null,
    completedAt,
    completedAtMs: parsed.completedAtMs,
  };
}

export function recordCompletedRun(
  prev: CompletedRunsState | null,
  record: CompletedFocusRunRecord,
): CompletedRunsState {
  const existingIds = prev && prev.scope === record.scope ? prev.recentRunIds : [];
  const recentRunIds = [record.runId, ...existingIds.filter((id) => id !== record.runId)].slice(
    0,
    MAX_COMPLETED_RUN_HISTORY,
  );
  return {
    scope: record.scope,
    latest: record,
    recentRunIds,
  };
}

export function serializeCompletedRunsState(state: CompletedRunsState): string {
  return JSON.stringify(state);
}

/**
 * Parses the tenant-scoped completed-runs history (and transparently reads legacy single-record payloads).
 * Flags `invalidOrMismatched: true` when corrupt or belonging to another tenant so callers can remove stale data.
 */
export function parseCompletedRunsState(raw: string | null, expectedScope: string | null): ParsedCompletedRunsResult {
  if (!raw || !expectedScope) return { state: null, invalidOrMismatched: false };
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { state: null, invalidOrMismatched: true };
    }
    if (parsed.scope !== expectedScope) {
      return { state: null, invalidOrMismatched: true };
    }
    if ("latest" in parsed) {
      const latest = parseSingleCompletedRecord(parsed.latest, expectedScope);
      if (!latest) return { state: null, invalidOrMismatched: true };
      const rawIds = Array.isArray(parsed.recentRunIds) ? parsed.recentRunIds : [];
      const seen = new Set<string>([latest.runId]);
      const recentRunIds = [latest.runId];
      for (const item of rawIds) {
        if (typeof item === "string" && item && !seen.has(item)) {
          seen.add(item);
          recentRunIds.push(item);
          if (recentRunIds.length >= MAX_COMPLETED_RUN_HISTORY) break;
        }
      }
      return { state: { scope: expectedScope, latest, recentRunIds }, invalidOrMismatched: false };
    }
    // Legacy single-record format fallback.
    const legacy = parseSingleCompletedRecord(parsed, expectedScope);
    if (!legacy) return { state: null, invalidOrMismatched: true };
    return {
      state: { scope: expectedScope, latest: legacy, recentRunIds: [legacy.runId] },
      invalidOrMismatched: false,
    };
  } catch {
    return { state: null, invalidOrMismatched: true };
  }
}

export function isRunAlreadyCompleted(
  state: CompletedRunsState | null,
  expectedScope: string,
  runId: string,
): boolean {
  return Boolean(
    state &&
      state.scope === expectedScope &&
      (state.latest.runId === runId || state.recentRunIds.includes(runId)),
  );
}

/**
 * Returns true only when a StorageEvent belongs to `localStorage`.
 * If `localStorage` is unavailable (`null`), any event carrying a non-null `storageArea`
 * (e.g. a same-origin iframe's `sessionStorage`) is rejected rather than falling through.
 */
export function isLocalStorageEvent(
  eventStorageArea: Storage | null | undefined,
  localStore: Storage | null,
): boolean {
  if (!eventStorageArea) return true;
  return localStore !== null && eventStorageArea === localStore;
}

/**
 * Returns true if an incoming storage update echoes the exact `runId` currently being completed
 * in this tab, preventing `onStorage` from bumping `instanceId` and invalidating `completingInstanceId` mid-POST.
 */
export function shouldIgnoreInFlightRunEcho(
  completingInstanceId: number | null,
  currentSession: ActiveFocusSession | null,
  incomingSession: ActiveFocusSession | null,
): boolean {
  return Boolean(
    completingInstanceId !== null &&
      currentSession !== null &&
      currentSession.instanceId === completingInstanceId &&
      incomingSession !== null &&
      incomingSession.runId === currentSession.runId,
  );
}

/**
 * Returns true if `raw` parses as a JSON object tagged with a different non-empty tenant `scope`.
 * Used to prevent a stale background tab from saving into or overwriting a newly logged-in tenant's data.
 */
export function hasDifferentStoredScope(raw: string | null, expectedScope: string): boolean {
  if (!raw || !expectedScope) return false;
  try {
    const parsed = JSON.parse(raw) as { scope?: unknown };
    return Boolean(
      parsed &&
        typeof parsed === "object" &&
        !Array.isArray(parsed) &&
        typeof parsed.scope === "string" &&
        parsed.scope.length > 0 &&
        parsed.scope !== expectedScope,
    );
  } catch {
    return false;
  }
}

/**
 * Checks whether a tab's in-memory `currentRunId` has been superseded, dismissed, or replaced by another
 * tenant in shared `localStorage` (e.g. while this tab was suspended in the background).
 */
export function isPersistedRunStale(
  storedRaw: string | null,
  expectedScope: string,
  currentRunId: string,
  hadPersistedSnapshot: boolean,
  nowMs: number,
): boolean {
  if (!storedRaw) return hadPersistedSnapshot;
  if (hasDifferentStoredScope(storedRaw, expectedScope)) return true;
  const hydrated = hydrateStoredFocusSession(storedRaw, expectedScope, nowMs, 0);
  if (hydrated.invalidOrMismatched) return false;
  return Boolean(hydrated.session && hydrated.session.runId !== currentRunId);
}

export type CompletionStorageResolution =
  | { kind: "proceed"; completedState: CompletedRunsState | null }
  | { kind: "tenant_switched" }
  | {
      kind: "external_sync";
      completedRecordToApply: CompletedFocusRunRecord | null;
      nextSession: ActiveFocusSession | null;
      nextLastPersistedRaw: string | null;
      removeStoredActive: boolean;
    };

/**
 * Single pure decision point shared by the lock-acquired pre-POST check and the `!acquired` timeout path.
 * Reconciles cross-tenant switches, already-completed runs, and external dismissals/replacements without
 * resurrecting dismissed `00:00` timers or silently wiping unsaved runs.
 */
export function reconcileCompletionStorage(
  storedActiveRaw: string | null,
  storedCompletedRaw: string | null,
  expectedScope: string,
  currentRunId: string,
  hadPersistedSnapshot: boolean,
  nowMs: number,
  nextInstanceId: number,
): CompletionStorageResolution {
  if (
    hasDifferentStoredScope(storedCompletedRaw, expectedScope) ||
    hasDifferentStoredScope(storedActiveRaw, expectedScope)
  ) {
    return { kind: "tenant_switched" };
  }

  const completedState = parseCompletedRunsState(storedCompletedRaw, expectedScope).state;
  const runConfirmedCompleted = isRunAlreadyCompleted(completedState, expectedScope, currentRunId);
  const runStale =
    !runConfirmedCompleted &&
    isPersistedRunStale(storedActiveRaw, expectedScope, currentRunId, hadPersistedSnapshot, nowMs);

  if (!runConfirmedCompleted && !runStale) {
    return { kind: "proceed", completedState };
  }

  const completedRecordToApply =
    runConfirmedCompleted && completedState?.latest.runId === currentRunId ? completedState.latest : null;

  if (!storedActiveRaw) {
    return {
      kind: "external_sync",
      completedRecordToApply,
      nextSession: null,
      nextLastPersistedRaw: null,
      removeStoredActive: false,
    };
  }

  const synced = hydrateStoredFocusSession(storedActiveRaw, expectedScope, nowMs, nextInstanceId);
  if (synced.invalidOrMismatched) {
    return {
      kind: "external_sync",
      completedRecordToApply,
      nextSession: null,
      nextLastPersistedRaw: null,
      removeStoredActive: false,
    };
  }

  const alreadyDoneInStorage = Boolean(
    synced.session &&
      ((runConfirmedCompleted && synced.session.runId === currentRunId) ||
        (synced.expiredOnLoad && isRunAlreadyCompleted(completedState, expectedScope, synced.session.runId))),
  );
  if (alreadyDoneInStorage) {
    return {
      kind: "external_sync",
      completedRecordToApply,
      nextSession: null,
      nextLastPersistedRaw: null,
      removeStoredActive: true,
    };
  }

  return {
    kind: "external_sync",
    completedRecordToApply,
    nextSession: synced.session,
    nextLastPersistedRaw: storedActiveRaw,
    removeStoredActive: false,
  };
}

export type PostSaveStorageGuard = "ok" | "tenant_switched" | "cleared_in_flight";

/**
 * Verifies after `POST /api/focus` resolves that another tab did not switch tenants, log out,
 * or clear focus storage while the request was in flight before writing back to `localStorage`.
 */
export function shouldAbortPostSaveStorageWrite(
  storedActiveRaw: string | null,
  storedCompletedRaw: string | null,
  expectedScope: string,
  hadPersistedSnapshot: boolean,
): PostSaveStorageGuard {
  if (
    hasDifferentStoredScope(storedCompletedRaw, expectedScope) ||
    hasDifferentStoredScope(storedActiveRaw, expectedScope)
  ) {
    return "tenant_switched";
  }
  if (hadPersistedSnapshot && storedActiveRaw === null) {
    return "cleared_in_flight";
  }
  return "ok";
}

export type StorageLeaseLockOptions = {
  leaseMs?: number;
  settleMs?: number;
  retryMs?: number;
  jitterMs?: number;
  timeoutMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  nextOwnerId?: () => string;
};

type StoredLeaseLock = {
  owner: string;
  expiresAt: number;
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Best-effort cross-tab mutex built on `localStorage` leases for browsers/contexts where Web Locks
 * (`navigator.locks`) are unavailable. Renews the lease while `work` runs and cleans up on completion.
 * Returns `true` if `work` ran, or `false` if another live tab held the lock past `timeoutMs`.
 */
export async function withStorageLeaseLock(
  storage: StorageLike | null,
  work: () => Promise<void>,
  options: StorageLeaseLockOptions = {},
): Promise<boolean> {
  if (!storage) {
    await work();
    return true;
  }

  const leaseMs = options.leaseMs ?? 15_000;
  const settleMs = options.settleMs ?? 25;
  const retryMs = options.retryMs ?? 45;
  const jitterMs = options.jitterMs ?? 35;
  const timeoutMs = options.timeoutMs ?? 35_000;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const owner = (options.nextOwnerId ?? generateFocusRunId)();

  const readLock = (): StoredLeaseLock | null => {
    const raw = storage.getItem(FOCUS_COMPLETE_LOCK_STORAGE_KEY);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<StoredLeaseLock>;
      if (
        parsed &&
        typeof parsed === "object" &&
        typeof parsed.owner === "string" &&
        parsed.owner.length > 0 &&
        typeof parsed.expiresAt === "number" &&
        Number.isFinite(parsed.expiresAt)
      ) {
        return { owner: parsed.owner, expiresAt: parsed.expiresAt };
      }
    } catch {
      // Corrupt lease payload can be reclaimed.
    }
    return null;
  };

  const deadline = now() + timeoutMs;
  while (now() < deadline) {
    let existing: StoredLeaseLock | null;
    try {
      existing = readLock();
    } catch {
      await work();
      return true;
    }

    if (!existing || existing.expiresAt <= now()) {
      try {
        storage.setItem(FOCUS_COMPLETE_LOCK_STORAGE_KEY, JSON.stringify({ owner, expiresAt: now() + leaseMs }));
      } catch {
        await work();
        return true;
      }

      if (settleMs > 0) await sleep(settleMs);

      let confirmed: StoredLeaseLock | null;
      try {
        confirmed = readLock();
      } catch {
        await work();
        return true;
      }

      if (confirmed?.owner === owner && confirmed.expiresAt > now()) {
        // Renew synchronously on acquisition so work() starts with a full leaseMs window (even after settle delay).
        try {
          storage.setItem(FOCUS_COMPLETE_LOCK_STORAGE_KEY, JSON.stringify({ owner, expiresAt: now() + leaseMs }));
        } catch {
          // Non-fatal; confirmed lease is still unexpired.
        }
        const renewEvery = Math.max(100, Math.floor(leaseMs / 3));
        const heartbeat =
          leaseMs > 0
            ? setInterval(() => {
                try {
                  if (readLock()?.owner === owner) {
                    storage.setItem(
                      FOCUS_COMPLETE_LOCK_STORAGE_KEY,
                      JSON.stringify({ owner, expiresAt: now() + leaseMs }),
                    );
                  }
                } catch {
                  // Non-fatal
                }
              }, renewEvery)
            : null;
        try {
          await work();
        } finally {
          if (heartbeat) clearInterval(heartbeat);
          try {
            if (readLock()?.owner === owner) {
              storage.removeItem(FOCUS_COMPLETE_LOCK_STORAGE_KEY);
            }
          } catch {
            // Non-fatal
          }
        }
        return true;
      }
    }

    const remaining = deadline - now();
    if (remaining <= 0) break;
    const waitMs = Math.min(remaining, retryMs + (jitterMs > 0 ? Math.floor(Math.random() * jitterMs) : 0));
    await sleep(Math.max(1, waitMs));
  }

  return false;
}

export type HydratedFocusResult = {
  session: ActiveFocusSession | null;
  expiredOnLoad: boolean;
  /** Exact wall-clock epoch ms when a running session expired while the tab was closed/reloading. */
  expiredAtMs: number | null;
  invalidOrMismatched: boolean;
};

/**
 * Validates and hydrates a tenant-scoped persistent focus snapshot.
 * Returns `expiredOnLoad: true` (and `expiredAtMs`) if a running timer finished while the tab was closed or reloading.
 */
export function hydrateStoredFocusSession(
  raw: string | null,
  expectedScope: string | null,
  nowMs: number,
  instanceId: number,
): HydratedFocusResult {
  if (!expectedScope || !raw) {
    return { session: null, expiredOnLoad: false, expiredAtMs: null, invalidOrMismatched: false };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { session: null, expiredOnLoad: false, expiredAtMs: null, invalidOrMismatched: true };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { session: null, expiredOnLoad: false, expiredAtMs: null, invalidOrMismatched: true };
  }

  const envelope = parsed as Partial<StoredFocusEnvelope>;
  if (typeof envelope.scope !== "string" || envelope.scope !== expectedScope) {
    return { session: null, expiredOnLoad: false, expiredAtMs: null, invalidOrMismatched: true };
  }

  const data = envelope.session as Partial<Omit<ActiveFocusSession, "instanceId">> | undefined;
  if (!data || typeof data !== "object" || !isValidFocusPreset(data.preset)) {
    return { session: null, expiredOnLoad: false, expiredAtMs: null, invalidOrMismatched: true };
  }

  if (typeof data.totalSeconds !== "number" || !Number.isFinite(data.totalSeconds) || data.totalSeconds <= 0) {
    return { session: null, expiredOnLoad: false, expiredAtMs: null, invalidOrMismatched: true };
  }

  const totalSeconds = Math.floor(data.totalSeconds);
  const presetInfo = FOCUS_PRESETS[data.preset];
  const taskId = typeof data.taskId === "string" ? data.taskId : null;
  const startedAt = typeof data.startedAt === "string" ? data.startedAt : null;
  const runId =
    typeof data.runId === "string" && data.runId.trim().length > 0
      ? data.runId
      : `legacy:${startedAt ?? "none"}:${data.preset}:${taskId ?? ""}:${totalSeconds}`;

  const base = {
    instanceId,
    runId,
    taskId,
    taskTitle: typeof data.taskTitle === "string" ? data.taskTitle : null,
    preset: data.preset,
    mode: presetInfo.mode,
    totalSeconds,
    startedAt,
  };

  if (data.running === true) {
    if (typeof data.endsAtMs !== "number" || !Number.isFinite(data.endsAtMs)) {
      return { session: null, expiredOnLoad: false, expiredAtMs: null, invalidOrMismatched: true };
    }
    const remainingSeconds = Math.max(0, Math.ceil((data.endsAtMs - nowMs) / 1000));
    if (remainingSeconds <= 0) {
      return {
        session: {
          ...base,
          remainingSeconds: 0,
          running: false,
          endsAtMs: null,
        },
        expiredOnLoad: true,
        expiredAtMs: data.endsAtMs,
        invalidOrMismatched: false,
      };
    }
    return {
      session: {
        ...base,
        remainingSeconds: Math.min(totalSeconds, remainingSeconds),
        running: true,
        endsAtMs: data.endsAtMs,
      },
      expiredOnLoad: false,
      expiredAtMs: null,
      invalidOrMismatched: false,
    };
  }

  if (typeof data.remainingSeconds !== "number" || !Number.isFinite(data.remainingSeconds)) {
    return { session: null, expiredOnLoad: false, expiredAtMs: null, invalidOrMismatched: true };
  }

  return {
    session: {
      ...base,
      remainingSeconds: Math.max(0, Math.min(totalSeconds, Math.floor(data.remainingSeconds))),
      running: false,
      endsAtMs: null,
    },
    expiredOnLoad: false,
    expiredAtMs: null,
    invalidOrMismatched: false,
  };
}

/** Clamps a floating timer's `(x, y)` coordinates inside the viewport with a consistent margin. */
export function clampTimerPosition(
  x: number,
  y: number,
  panelWidth: number,
  panelHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  margin: number = TIMER_VIEWPORT_MARGIN,
): TimerPosition {
  const safeMargin = Math.max(0, margin);
  const safePanelW = Math.max(0, panelWidth);
  const safePanelH = Math.max(0, panelHeight);
  const maxX = Math.max(safeMargin, viewportWidth - safePanelW - safeMargin);
  const maxY = Math.max(safeMargin, viewportHeight - safePanelH - safeMargin);
  const clampedX = Math.min(maxX, Math.max(safeMargin, Number.isFinite(x) ? x : safeMargin));
  const clampedY = Math.min(maxY, Math.max(safeMargin, Number.isFinite(y) ? y : safeMargin));
  return { x: Math.round(clampedX), y: Math.round(clampedY) };
}

/** Cycles a floating timer to the next distinct viewport corner (accessible single-click non-drag fallback). */
export function nextTimerCornerPosition(
  current: TimerPosition,
  panelWidth: number,
  panelHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  margin: number = TIMER_VIEWPORT_MARGIN,
): TimerPosition {
  const safeMargin = Math.max(0, margin);
  const safePanelW = Math.max(0, panelWidth);
  const safePanelH = Math.max(0, panelHeight);
  const left = Math.round(safeMargin);
  const top = Math.round(safeMargin);
  const right = Math.round(Math.max(safeMargin, viewportWidth - safePanelW - safeMargin));
  const bottom = Math.round(Math.max(safeMargin, viewportHeight - safePanelH - safeMargin));
  const candidates: TimerPosition[] = [
    { x: right, y: bottom },
    { x: right, y: top },
    { x: left, y: top },
    { x: left, y: bottom },
  ];
  // Deduplicate identical corners on narrow or short viewports so cycling never stalls on a repeated coordinate.
  const corners: TimerPosition[] = [];
  for (const corner of candidates) {
    if (!corners.some((existing) => existing.x === corner.x && existing.y === corner.y)) {
      corners.push(corner);
    }
  }
  let nearestIndex = 0;
  let nearestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < corners.length; i += 1) {
    const dx = current.x - corners[i].x;
    const dy = current.y - corners[i].y;
    const dist = dx * dx + dy * dy;
    if (dist < nearestDist) {
      nearestDist = dist;
      nearestIndex = i;
    }
  }
  return corners[(nearestIndex + 1) % corners.length];
}

export function serializeTimerPosition(position: TimerPosition): string {
  return JSON.stringify({ x: Math.round(position.x), y: Math.round(position.y) });
}

export function parseStoredTimerPosition(raw: string | null): TimerPosition | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<TimerPosition>;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.x !== "number" ||
      !Number.isFinite(parsed.x) ||
      typeof parsed.y !== "number" ||
      !Number.isFinite(parsed.y)
    ) {
      return null;
    }
    return { x: Math.round(parsed.x), y: Math.round(parsed.y) };
  } catch {
    return null;
  }
}
