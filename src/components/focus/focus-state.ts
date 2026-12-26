import { ApiError } from "@/lib/client-api";

export type FocusPreset = "focus" | "short_break" | "long_break" | "quick_1m";
export type FocusMode = "focus" | "break";

export const FOCUS_PRESETS: Record<FocusPreset, { minutes: number; mode: FocusMode }> = {
  focus: { minutes: 25, mode: "focus" },
  short_break: { minutes: 5, mode: "break" },
  long_break: { minutes: 15, mode: "break" },
  quick_1m: { minutes: 1, mode: "focus" },
};

export const FOCUS_SESSION_STORAGE_KEY = "lifeos.focus.active";

export type ActiveFocusSession = {
  instanceId: number;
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

export function resolveFocusStorageScope(tenantId: string | null, ownerTenant: string): string | null {
  if (tenantId === null) return null;
  return tenantId === ownerTenant ? "owner" : `guest:${tenantId}`;
}

export function effectiveFocusScope(pathname: string, storageScope: string | null, loggedOut: boolean): string | null {
  if (loggedOut || pathname === "/login") return null;
  return storageScope;
}

export function shouldPersistFocusSession(effectiveScope: string | null, hydratedScope: string | null): boolean {
  return Boolean(effectiveScope && hydratedScope === effectiveScope);
}

export function resumeFocusSession(
  prev: ActiveFocusSession | null,
  nowMs: number,
  nextInstanceId: () => number,
): ActiveFocusSession | null {
  if (!prev || prev.running) return prev;
  const restarting = prev.remainingSeconds <= 0;
  const remaining = restarting ? prev.totalSeconds : prev.remainingSeconds;
  const instanceId = restarting ? nextInstanceId() : prev.instanceId;
  return {
    ...prev,
    instanceId,
    remainingSeconds: remaining,
    running: true,
    startedAt: restarting || !prev.startedAt ? new Date(nowMs).toISOString() : prev.startedAt,
    endsAtMs: nowMs + remaining * 1000,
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
): ActiveFocusSession | null {
  if (!prev || prev.instanceId !== completingId) return prev;
  const nextPreset: FocusPreset = completedMode === "focus" ? "short_break" : "focus";
  const nextConfig = FOCUS_PRESETS[nextPreset];
  return {
    instanceId: nextInstanceId,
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

export function serializeFocusSession(scope: string, session: ActiveFocusSession): string {
  const { instanceId: _instanceId, ...rest } = session;
  const payload: StoredFocusEnvelope = { scope, session: rest };
  return JSON.stringify(payload);
}

export type HydratedFocusResult = {
  session: ActiveFocusSession | null;
  expiredOnLoad: boolean;
  invalidOrMismatched: boolean;
};

/**
 * Validates and hydrates a tenant-scoped sessionStorage snapshot.
 * Returns `expiredOnLoad: true` if a running timer finished while the page was reloading.
 */
export function hydrateStoredFocusSession(
  raw: string | null,
  expectedScope: string | null,
  nowMs: number,
  instanceId: number,
): HydratedFocusResult {
  if (!expectedScope || !raw) {
    return { session: null, expiredOnLoad: false, invalidOrMismatched: false };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { session: null, expiredOnLoad: false, invalidOrMismatched: true };
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { session: null, expiredOnLoad: false, invalidOrMismatched: true };
  }

  const envelope = parsed as Partial<StoredFocusEnvelope>;
  if (typeof envelope.scope !== "string" || envelope.scope !== expectedScope) {
    return { session: null, expiredOnLoad: false, invalidOrMismatched: true };
  }

  const data = envelope.session;
  if (!data || typeof data !== "object" || !isValidFocusPreset(data.preset)) {
    return { session: null, expiredOnLoad: false, invalidOrMismatched: true };
  }

  if (typeof data.totalSeconds !== "number" || !Number.isFinite(data.totalSeconds) || data.totalSeconds <= 0) {
    return { session: null, expiredOnLoad: false, invalidOrMismatched: true };
  }

  const totalSeconds = Math.floor(data.totalSeconds);
  const presetInfo = FOCUS_PRESETS[data.preset];
  const base = {
    instanceId,
    taskId: typeof data.taskId === "string" ? data.taskId : null,
    taskTitle: typeof data.taskTitle === "string" ? data.taskTitle : null,
    preset: data.preset,
    mode: presetInfo.mode,
    totalSeconds,
    startedAt: typeof data.startedAt === "string" ? data.startedAt : null,
  };

  if (data.running === true) {
    if (typeof data.endsAtMs !== "number" || !Number.isFinite(data.endsAtMs)) {
      return { session: null, expiredOnLoad: false, invalidOrMismatched: true };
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
      invalidOrMismatched: false,
    };
  }

  if (typeof data.remainingSeconds !== "number" || !Number.isFinite(data.remainingSeconds)) {
    return { session: null, expiredOnLoad: false, invalidOrMismatched: true };
  }

  return {
    session: {
      ...base,
      remainingSeconds: Math.max(0, Math.min(totalSeconds, Math.floor(data.remainingSeconds))),
      running: false,
      endsAtMs: null,
    },
    expiredOnLoad: false,
    invalidOrMismatched: false,
  };
}
