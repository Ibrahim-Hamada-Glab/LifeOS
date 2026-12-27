"use client";

import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { useShell } from "@/components/shell/shell-context";
import { errorText } from "@/i18n/error-text";
import { useTimeZone } from "@/i18n/provider";
import { apiFetch } from "@/lib/client-api";
import { playFocusChime } from "./chime";
import {
  computeFocusDurationMinutes,
  countsTowardTodayFocus,
  detachFocusTask,
  effectiveFocusScope,
  FOCUS_COMPLETED_RUN_STORAGE_KEY,
  FOCUS_PRESETS,
  FOCUS_SESSION_STORAGE_KEY,
  generateFocusRunId,
  hydrateStoredFocusSession,
  isRunAlreadyCompleted,
  parseCompletedRunRecord,
  readStoredFocusRaw,
  resetFocusSession,
  resolveFocusCompletedAt,
  resumeFocusSession,
  saveFocusWithDeletedTaskFallback,
  serializeCompletedRunRecord,
  serializeFocusSession,
  shouldPersistFocusSession,
  transitionAfterFocusComplete,
  type ActiveFocusSession,
  type CompletedFocusRunRecord,
  type FocusMode,
  type FocusPreset,
} from "./focus-state";
import { formatFocusDuration } from "./format-duration";

export { FOCUS_PRESETS, type ActiveFocusSession, type FocusMode, type FocusPreset };

export type CompletedFocusEvent = {
  taskId: string | null;
  addedMinutes: number;
  taskTotalFocusMinutes: number | null;
  seq: number;
};

type SavedFocusResponse = {
  id: string;
  taskId: string | null;
  durationMinutes: number;
  mode: FocusMode;
  startedAt: string;
  completedAt: string;
  taskTotalFocusMinutes: number | null;
};

type FocusTimerContextValue = {
  session: ActiveFocusSession | null;
  saving: boolean;
  todayFocusMinutes: number;
  syncTodayFocusMinutes: (minutes: number) => void;
  lastCompletedFocus: CompletedFocusEvent | null;
  soundEnabled: boolean;
  setSoundEnabled: (enabled: boolean) => void;
  notificationsEnabled: boolean;
  notificationsSupported: boolean;
  toggleNotifications: () => Promise<void>;
  startForTask: (task: { id: string; title: string }, preset?: FocusPreset) => void;
  startPreset: (preset: FocusPreset) => void;
  pause: () => void;
  resume: () => void;
  reset: () => void;
  finishEarly: () => Promise<void>;
  detachTask: (taskId: string) => void;
  dismiss: () => void;
};

const FocusTimerContext = createContext<FocusTimerContextValue | null>(null);

const SOUND_STORAGE_KEY = "lifeos.focus.sound";
const NOTIFY_STORAGE_KEY = "lifeos.focus.notifications";
const COMPLETE_LOCK_NAME = "lifeos.focus.complete";
const TICK_MS = 250;

const clearListeners = new Set<() => void>();

/** Registers a callback invoked synchronously when clearStoredFocusSession runs. */
export function onClearStoredFocusSession(listener: () => void): () => void {
  clearListeners.add(listener);
  return () => {
    clearListeners.delete(listener);
  };
}

/**
 * Stops any live FocusProvider timer/persistence synchronously and removes cached browser storage state.
 * Called on logout and guest session expiry so the tick interval cannot re-persist before navigation completes.
 */
export function clearStoredFocusSession(): void {
  for (const listener of clearListeners) listener();
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(FOCUS_SESSION_STORAGE_KEY);
    localStorage.removeItem(FOCUS_COMPLETED_RUN_STORAGE_KEY);
  } catch {
    // Non-fatal
  }
  try {
    sessionStorage.removeItem(FOCUS_SESSION_STORAGE_KEY);
  } catch {
    // Non-fatal
  }
}

/** Serializes completion across open tabs via Web Locks so a finishing timer is never double-saved. */
async function withCrossTabLock(work: () => Promise<void>): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.locks && typeof navigator.locks.request === "function") {
    await navigator.locks.request(COMPLETE_LOCK_NAME, async () => {
      await work();
    });
    return;
  }
  await work();
}

export function useFocusTimer(): FocusTimerContextValue {
  const ctx = useContext(FocusTimerContext);
  if (!ctx) throw new Error("useFocusTimer must be used inside FocusProvider");
  return ctx;
}

export function FocusProvider({
  initialTodayFocusMinutes,
  storageScope,
  children,
}: {
  initialTodayFocusMinutes: number;
  /** Tenant scope key for storage isolation, or null when unauthenticated (e.g., /login). */
  storageScope: string | null;
  children: ReactNode;
}) {
  const { t } = useTranslation(["focus", "common"]);
  const tRef = useRef(t);
  tRef.current = t;
  const { notify } = useShell();
  const pathname = usePathname();
  const timeZone = useTimeZone();
  const timeZoneRef = useRef(timeZone);
  timeZoneRef.current = timeZone;

  const [loggedOut, setLoggedOut] = useState(false);
  const effectiveScope = effectiveFocusScope(pathname, storageScope, loggedOut);

  const [session, setSession] = useState<ActiveFocusSession | null>(null);
  const [hydratedScope, setHydratedScope] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [todayFocusMinutes, setTodayFocusMinutes] = useState(initialTodayFocusMinutes);
  const [lastCompletedFocus, setLastCompletedFocus] = useState<CompletedFocusEvent | null>(null);
  const [soundEnabled, setSoundEnabledState] = useState(true);
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [notificationsSupported, setNotificationsSupported] = useState(false);

  const sessionRef = useRef<ActiveFocusSession | null>(null);
  sessionRef.current = session;
  const storageScopeRef = useRef<string | null>(effectiveScope);
  storageScopeRef.current = effectiveScope;
  const soundRef = useRef(soundEnabled);
  soundRef.current = soundEnabled;
  const notifyPrefRef = useRef(notificationsEnabled);
  notifyPrefRef.current = notificationsEnabled;
  const completingInstanceRef = useRef<number | null>(null);
  const completedExpiredRawRef = useRef<string | null>(null);
  const lastPersistedRawRef = useRef<string | null>(null);
  const seenCompletedRunIdRef = useRef<string | null>(null);
  const instanceIdRef = useRef(0);
  const seqRef = useRef(0);

  useEffect(() => {
    setTodayFocusMinutes(initialTodayFocusMinutes);
  }, [initialTodayFocusMinutes]);

  // Synchronously halt ticking/persistence the moment logout or guest-expiry triggers.
  useEffect(
    () =>
      onClearStoredFocusSession(() => {
        storageScopeRef.current = null;
        sessionRef.current = null;
        completingInstanceRef.current = null;
        completedExpiredRawRef.current = null;
        lastPersistedRawRef.current = null;
        seenCompletedRunIdRef.current = null;
        setLoggedOut(true);
        setSaving(false);
        setSession(null);
        setHydratedScope(null);
      }),
    [],
  );

  const applyCompletedRunStats = useCallback((record: CompletedFocusRunRecord) => {
    if (record.runId === seenCompletedRunIdRef.current) return;
    seenCompletedRunIdRef.current = record.runId;
    if (countsTowardTodayFocus(record.mode, record.completedAt, Date.now(), timeZoneRef.current)) {
      setTodayFocusMinutes((mins) => mins + record.addedMinutes);
    }
    if (record.mode === "focus") {
      seqRef.current += 1;
      setLastCompletedFocus({
        taskId: record.taskId,
        addedMinutes: record.addedMinutes,
        taskTotalFocusMinutes: record.taskTotalFocusMinutes,
        seq: seqRef.current,
      });
    }
  }, []);

  const syncTodayFocusMinutes = useCallback((minutes: number) => {
    setTodayFocusMinutes(Math.max(0, Math.round(minutes)));
  }, []);

  const setSoundEnabled = useCallback((enabled: boolean) => {
    setSoundEnabledState(enabled);
    try {
      localStorage.setItem(SOUND_STORAGE_KEY, String(enabled));
    } catch {
      // Non-fatal
    }
  }, []);

  const toggleNotifications = useCallback(async () => {
    if (typeof Notification === "undefined") return;
    if (notificationsEnabled) {
      setNotificationsEnabled(false);
      try {
        localStorage.setItem(NOTIFY_STORAGE_KEY, "false");
      } catch {
        // Non-fatal
      }
      return;
    }
    if (Notification.permission === "denied") {
      notify(tRef.current("focus:controls.notificationsBlocked"));
      return;
    }
    const permission =
      Notification.permission === "granted" ? "granted" : await Notification.requestPermission().catch(() => "denied");
    if (permission === "granted") {
      setNotificationsEnabled(true);
      try {
        localStorage.setItem(NOTIFY_STORAGE_KEY, "true");
      } catch {
        // Non-fatal
      }
    } else {
      notify(tRef.current("focus:controls.notificationsBlocked"));
    }
  }, [notificationsEnabled, notify]);

  const completeSession = useCallback(
    async (early: boolean, overrideSession?: ActiveFocusSession, expiredAtMs?: number | null) => {
      const scope = storageScopeRef.current;
      if (!scope) return;
      const current = overrideSession ?? sessionRef.current;
      if (!current || completingInstanceRef.current === current.instanceId) return;
      const completingId = current.instanceId;
      completingInstanceRef.current = completingId;
      setSaving(true);

      const now = Date.now();
      const remaining =
        current.running && current.endsAtMs
          ? Math.max(0, Math.ceil((current.endsAtMs - now) / 1000))
          : current.remainingSeconds;
      const durationMinutes = computeFocusDurationMinutes(current.totalSeconds, remaining, early);
      const startedAt = current.startedAt ?? new Date(now - durationMinutes * 60_000).toISOString();
      const completedAt = resolveFocusCompletedAt(now, startedAt, early, expiredAtMs);

      const postSession = (taskId: string | null) =>
        apiFetch<SavedFocusResponse>("/api/focus", {
          method: "POST",
          body: {
            taskId,
            durationMinutes,
            mode: current.mode,
            startedAt,
            completedAt,
          },
        });

      try {
        await withCrossTabLock(async () => {
          const activeScope = storageScopeRef.current;
          if (!activeScope) return;

          // If another open tab already completed this exact runId while we waited on the lock, sync its result.
          try {
            const existingCompleted = parseCompletedRunRecord(
              localStorage.getItem(FOCUS_COMPLETED_RUN_STORAGE_KEY),
              activeScope,
            );
            if (isRunAlreadyCompleted(existingCompleted, activeScope, current.runId) && existingCompleted) {
              applyCompletedRunStats(existingCompleted);
              if (sessionRef.current?.instanceId === completingId) {
                const latestRaw = localStorage.getItem(FOCUS_SESSION_STORAGE_KEY);
                if (!latestRaw) {
                  lastPersistedRawRef.current = null;
                  setSession(null);
                } else {
                  instanceIdRef.current += 1;
                  const synced = hydrateStoredFocusSession(latestRaw, activeScope, Date.now(), instanceIdRef.current);
                  lastPersistedRawRef.current = synced.invalidOrMismatched ? null : latestRaw;
                  setSession(synced.invalidOrMismatched ? null : synced.session);
                }
              }
              return;
            }
          } catch {
            // Proceed if localStorage is unavailable.
          }

          const { saved, linkedTaskDeleted, displayTaskTitle } = await saveFocusWithDeletedTaskFallback(
            { id: current.taskId, title: current.taskTitle },
            postSession,
          );
          if (!storageScopeRef.current) return;

          const completedRecord: CompletedFocusRunRecord = {
            scope: activeScope,
            runId: current.runId,
            mode: saved.mode,
            taskId: saved.taskId,
            addedMinutes: saved.durationMinutes,
            taskTotalFocusMinutes: saved.taskTotalFocusMinutes,
            completedAt: saved.completedAt,
            completedAtMs: Date.now(),
          };
          applyCompletedRunStats(completedRecord);
          try {
            localStorage.setItem(FOCUS_COMPLETED_RUN_STORAGE_KEY, serializeCompletedRunRecord(completedRecord));
          } catch {
            // Non-fatal
          }

          if (soundRef.current) playFocusChime();

          const durationText = formatFocusDuration(tRef.current, saved.durationMinutes);
          if (notifyPrefRef.current && typeof Notification !== "undefined" && Notification.permission === "granted") {
            try {
              if (saved.mode === "focus") {
                new Notification(tRef.current("focus:notification.focusDoneTitle"), {
                  body: displayTaskTitle
                    ? tRef.current("focus:notification.focusDoneTaskBody", {
                        duration: durationText,
                        task: displayTaskTitle,
                      })
                    : tRef.current("focus:notification.focusDoneBody", { duration: durationText }),
                });
              } else {
                new Notification(tRef.current("focus:notification.breakDoneTitle"), {
                  body: tRef.current("focus:notification.breakDoneBody"),
                });
              }
            } catch {
              // Ignore notification errors in restricted contexts.
            }
          }

          notify(
            saved.mode === "focus"
              ? tRef.current("focus:notices.focusSaved", { duration: durationText })
              : tRef.current("focus:notices.breakDone"),
          );

          // Only update the visible timer if the user did not dismiss, log out, or switch tasks while saving.
          if (storageScopeRef.current && sessionRef.current?.instanceId === completingId) {
            const nextId = (instanceIdRef.current += 1);
            const nextRun = generateFocusRunId();
            const optimisticNext = transitionAfterFocusComplete(
              sessionRef.current,
              completingId,
              current.mode,
              linkedTaskDeleted,
              nextId,
              nextRun,
            );
            // Persist the transitioned session before releasing the cross-tab lock so waiting peer tabs read it immediately.
            if (optimisticNext && optimisticNext !== sessionRef.current) {
              try {
                const serializedNext = serializeFocusSession(activeScope, optimisticNext);
                localStorage.setItem(FOCUS_SESSION_STORAGE_KEY, serializedNext);
                lastPersistedRawRef.current = serializedNext;
              } catch {
                // Non-fatal
              }
            }
            setSession((prev) =>
              transitionAfterFocusComplete(prev, completingId, current.mode, linkedTaskDeleted, nextId, nextRun),
            );
          }
        });
      } catch (cause) {
        if (!storageScopeRef.current) return;
        if (sessionRef.current?.instanceId === completingId) {
          setSession((prev) =>
            prev && prev.instanceId === completingId
              ? { ...prev, running: false, remainingSeconds: remaining, endsAtMs: null }
              : prev,
          );
        }
        notify(errorText(tRef.current, cause, tRef.current("focus:notices.saveError")));
      } finally {
        if (completingInstanceRef.current === completingId) {
          completingInstanceRef.current = null;
          setSaving(false);
        }
      }
    },
    [notify, applyCompletedRunStats],
  );

  // Hydrate browser-only preferences once after mount.
  useEffect(() => {
    try {
      const savedSound = localStorage.getItem(SOUND_STORAGE_KEY);
      if (savedSound === "false") setSoundEnabledState(false);

      const supported = typeof Notification !== "undefined";
      setNotificationsSupported(supported);
      const savedNotify = localStorage.getItem(NOTIFY_STORAGE_KEY);
      if (supported && savedNotify === "true" && Notification.permission === "granted") {
        setNotificationsEnabled(true);
      }
    } catch {
      // Ignore storage access errors in restricted browsing contexts.
    }
  }, []);

  // Hydrate tenant-scoped persistent timer snapshot from localStorage (migrating any legacy sessionStorage state).
  useEffect(() => {
    if (!effectiveScope) {
      setSession(null);
      setHydratedScope(null);
      lastPersistedRawRef.current = null;
      return;
    }

    try {
      const { raw, migratedFromLegacy } = readStoredFocusRaw(localStorage, sessionStorage);

      if (raw && completedExpiredRawRef.current === raw && sessionRef.current) {
        setHydratedScope(effectiveScope);
        return;
      }

      instanceIdRef.current += 1;
      const hydrated = hydrateStoredFocusSession(raw, effectiveScope, Date.now(), instanceIdRef.current);
      if (hydrated.invalidOrMismatched) {
        localStorage.removeItem(FOCUS_SESSION_STORAGE_KEY);
        if (migratedFromLegacy) {
          try {
            sessionStorage.removeItem(FOCUS_SESSION_STORAGE_KEY);
          } catch {
            // Non-fatal
          }
        }
        lastPersistedRawRef.current = null;
        setSession(null);
        setHydratedScope(effectiveScope);
        return;
      }

      // If this runId was already completed in another tab, skip re-saving on reopen.
      if (hydrated.expiredOnLoad && hydrated.session) {
        const lastCompleted = parseCompletedRunRecord(
          localStorage.getItem(FOCUS_COMPLETED_RUN_STORAGE_KEY),
          effectiveScope,
        );
        if (isRunAlreadyCompleted(lastCompleted, effectiveScope, hydrated.session.runId)) {
          localStorage.removeItem(FOCUS_SESSION_STORAGE_KEY);
          if (migratedFromLegacy) {
            try {
              sessionStorage.removeItem(FOCUS_SESSION_STORAGE_KEY);
            } catch {
              // Non-fatal
            }
          }
          lastPersistedRawRef.current = null;
          setSession(null);
          setHydratedScope(effectiveScope);
          return;
        }
      }

      // Persist legacy sessionStorage snapshot to localStorage BEFORE removing sessionStorage so it cannot be lost mid-save.
      if (migratedFromLegacy && raw && hydrated.session) {
        try {
          localStorage.setItem(FOCUS_SESSION_STORAGE_KEY, raw);
          sessionStorage.removeItem(FOCUS_SESSION_STORAGE_KEY);
        } catch {
          // Non-fatal
        }
      }

      lastPersistedRawRef.current = hydrated.session ? raw : null;
      setSession(hydrated.session);
      setHydratedScope(effectiveScope);

      if (hydrated.expiredOnLoad && hydrated.session) {
        completedExpiredRawRef.current = raw;
        sessionRef.current = hydrated.session;
        void completeSession(false, hydrated.session, hydrated.expiredAtMs);
      }
    } catch {
      setSession(null);
      setHydratedScope(effectiveScope);
    }
  }, [effectiveScope, completeSession]);

  // Keep multiple open tabs synchronized when another tab starts, pauses, resets, completes, or clears the timer.
  useEffect(() => {
    if (!effectiveScope) return;

    const onStorage = (event: StorageEvent) => {
      if (event.storageArea && event.storageArea !== localStorage) return;
      if (!storageScopeRef.current || storageScopeRef.current !== effectiveScope) return;

      if (event.key === null) {
        lastPersistedRawRef.current = null;
        setSession(null);
        return;
      }

      if (event.key === FOCUS_COMPLETED_RUN_STORAGE_KEY && event.newValue) {
        const record = parseCompletedRunRecord(event.newValue, effectiveScope);
        if (record) applyCompletedRunStats(record);
        return;
      }

      if (event.key !== FOCUS_SESSION_STORAGE_KEY) return;
      if (event.newValue === lastPersistedRawRef.current) return;

      if (!event.newValue) {
        lastPersistedRawRef.current = null;
        setSession(null);
        return;
      }

      instanceIdRef.current += 1;
      const hydrated = hydrateStoredFocusSession(event.newValue, effectiveScope, Date.now(), instanceIdRef.current);
      if (hydrated.invalidOrMismatched) {
        lastPersistedRawRef.current = null;
        setSession(null);
        return;
      }
      lastPersistedRawRef.current = event.newValue;
      setSession(hydrated.session);
    };

    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [effectiveScope, applyCompletedRunStats]);

  // Persist active session scoped to the active tenant in localStorage only after hydration has committed and not mid-save.
  useEffect(() => {
    if (!shouldPersistFocusSession(effectiveScope, hydratedScope, saving) || !effectiveScope) return;
    try {
      if (session) {
        const serialized = serializeFocusSession(effectiveScope, session);
        if (serialized !== lastPersistedRawRef.current) {
          localStorage.setItem(FOCUS_SESSION_STORAGE_KEY, serialized);
          lastPersistedRawRef.current = serialized;
        }
      } else if (lastPersistedRawRef.current !== null) {
        localStorage.removeItem(FOCUS_SESSION_STORAGE_KEY);
        lastPersistedRawRef.current = null;
      }
    } catch {
      // Non-fatal
    }
  }, [session, effectiveScope, hydratedScope, saving]);

  // Wall-clock tick + visibility sync prevents setInterval throttling drift in background tabs.
  useEffect(() => {
    if (!effectiveScope || !session?.running || !session.endsAtMs) return;

    const syncRemaining = () => {
      if (!storageScopeRef.current) return;
      const current = sessionRef.current;
      if (!current?.running || !current.endsAtMs) return;
      const nextRemaining = Math.max(0, Math.ceil((current.endsAtMs - Date.now()) / 1000));
      if (nextRemaining <= 0) {
        const expiredAt = current.endsAtMs;
        setSession((prev) =>
          prev && prev.instanceId === current.instanceId
            ? { ...prev, remainingSeconds: 0, running: false, endsAtMs: null }
            : prev,
        );
        void completeSession(false, { ...current, remainingSeconds: 0, running: false, endsAtMs: null }, expiredAt);
      } else if (nextRemaining !== current.remainingSeconds) {
        setSession((prev) =>
          prev && prev.instanceId === current.instanceId ? { ...prev, remainingSeconds: nextRemaining } : prev,
        );
      }
    };

    const timer = setInterval(syncRemaining, TICK_MS);
    const onVisibility = () => {
      if (document.visibilityState === "visible") syncRemaining();
    };
    document.addEventListener("visibilitychange", onVisibility);
    syncRemaining();

    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [effectiveScope, session?.running, session?.endsAtMs, completeSession]);

  const startForTask = useCallback((task: { id: string; title: string }, preset: FocusPreset = "focus") => {
    if (!storageScopeRef.current) return;
    const config = FOCUS_PRESETS[preset];
    const totalSeconds = config.minutes * 60;
    const now = Date.now();
    instanceIdRef.current += 1;
    setSession({
      instanceId: instanceIdRef.current,
      runId: generateFocusRunId(now),
      taskId: task.id,
      taskTitle: task.title,
      preset,
      mode: config.mode,
      totalSeconds,
      remainingSeconds: totalSeconds,
      running: true,
      startedAt: new Date(now).toISOString(),
      endsAtMs: now + totalSeconds * 1000,
    });
  }, []);

  const startPreset = useCallback((preset: FocusPreset) => {
    if (!storageScopeRef.current) return;
    const config = FOCUS_PRESETS[preset];
    const totalSeconds = config.minutes * 60;
    const now = Date.now();
    instanceIdRef.current += 1;
    setSession((prev) => ({
      instanceId: instanceIdRef.current,
      runId: generateFocusRunId(now),
      taskId: prev?.taskId ?? null,
      taskTitle: prev?.taskTitle ?? null,
      preset,
      mode: config.mode,
      totalSeconds,
      remainingSeconds: totalSeconds,
      running: true,
      startedAt: new Date(now).toISOString(),
      endsAtMs: now + totalSeconds * 1000,
    }));
  }, []);

  const pause = useCallback(() => {
    setSession((prev) => {
      if (!prev || !prev.running) return prev;
      const remaining = prev.endsAtMs
        ? Math.max(0, Math.ceil((prev.endsAtMs - Date.now()) / 1000))
        : prev.remainingSeconds;
      return { ...prev, running: false, remainingSeconds: remaining, endsAtMs: null };
    });
  }, []);

  const resume = useCallback(() => {
    setSession((prev) => resumeFocusSession(prev, Date.now(), () => (instanceIdRef.current += 1)));
  }, []);

  const reset = useCallback(() => {
    setSession((prev) => resetFocusSession(prev));
  }, []);

  const finishEarly = useCallback(() => completeSession(true), [completeSession]);

  const detachTask = useCallback((taskId: string) => {
    setSession((prev) => detachFocusTask(prev, taskId));
  }, []);

  const dismiss = useCallback(() => {
    setSession(null);
  }, []);

  const value = useMemo<FocusTimerContextValue>(
    () => ({
      session,
      saving,
      todayFocusMinutes,
      syncTodayFocusMinutes,
      lastCompletedFocus,
      soundEnabled,
      setSoundEnabled,
      notificationsEnabled,
      notificationsSupported,
      toggleNotifications,
      startForTask,
      startPreset,
      pause,
      resume,
      reset,
      finishEarly,
      detachTask,
      dismiss,
    }),
    [
      session,
      saving,
      todayFocusMinutes,
      syncTodayFocusMinutes,
      lastCompletedFocus,
      soundEnabled,
      setSoundEnabled,
      notificationsEnabled,
      notificationsSupported,
      toggleNotifications,
      startForTask,
      startPreset,
      pause,
      resume,
      reset,
      finishEarly,
      detachTask,
      dismiss,
    ],
  );

  return <FocusTimerContext value={value}>{children}</FocusTimerContext>;
}
