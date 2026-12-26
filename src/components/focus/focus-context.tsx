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
import { ApiError, apiFetch } from "@/lib/client-api";
import { playFocusChime } from "./chime";
import {
  computeFocusDurationMinutes,
  detachFocusTask,
  effectiveFocusScope,
  FOCUS_PRESETS,
  FOCUS_SESSION_STORAGE_KEY,
  hydrateStoredFocusSession,
  resumeFocusSession,
  serializeFocusSession,
  shouldPersistFocusSession,
  type ActiveFocusSession,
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
 * Stops any live FocusProvider timer/persistence synchronously and removes cached sessionStorage state.
 * Called on logout and guest session expiry so the tick interval cannot re-persist before navigation completes.
 */
export function clearStoredFocusSession(): void {
  for (const listener of clearListeners) listener();
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(FOCUS_SESSION_STORAGE_KEY);
  } catch {
    // Non-fatal
  }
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
  /** Tenant scope key for sessionStorage isolation, or null when unauthenticated (e.g., /login). */
  storageScope: string | null;
  children: ReactNode;
}) {
  const { t } = useTranslation(["focus", "common"]);
  const tRef = useRef(t);
  tRef.current = t;
  const { notify } = useShell();
  const pathname = usePathname();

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
        setLoggedOut(true);
        setSession(null);
        setHydratedScope(null);
      }),
    [],
  );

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
    async (early: boolean, overrideSession?: ActiveFocusSession) => {
      if (!storageScopeRef.current) return;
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
      const completedAt = new Date(now).toISOString();
      const startedAt = current.startedAt ?? new Date(now - durationMinutes * 60_000).toISOString();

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
        let saved: SavedFocusResponse;
        let linkedTaskDeleted = false;
        try {
          saved = await postSession(current.taskId);
        } catch (cause) {
          // If the linked task was deleted while timing (e.g. in another tab or MCP), save unlinked instead of losing time.
          if (current.taskId && cause instanceof ApiError && cause.status === 400 && cause.code === "linkedItemMissing") {
            linkedTaskDeleted = true;
            saved = await postSession(null);
          } else {
            throw cause;
          }
        }

        if (saved.mode === "focus") {
          setTodayFocusMinutes((mins) => mins + saved.durationMinutes);
          seqRef.current += 1;
          setLastCompletedFocus({
            taskId: saved.taskId,
            addedMinutes: saved.durationMinutes,
            taskTotalFocusMinutes: saved.taskTotalFocusMinutes,
            seq: seqRef.current,
          });
        }

        if (soundRef.current) playFocusChime();

        const durationText = formatFocusDuration(tRef.current, saved.durationMinutes);
        const displayTaskTitle = linkedTaskDeleted ? null : current.taskTitle;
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
          const nextPreset: FocusPreset = current.mode === "focus" ? "short_break" : "focus";
          const nextConfig = FOCUS_PRESETS[nextPreset];
          instanceIdRef.current += 1;
          setSession({
            instanceId: instanceIdRef.current,
            taskId: linkedTaskDeleted ? null : current.taskId,
            taskTitle: displayTaskTitle,
            preset: nextPreset,
            mode: nextConfig.mode,
            totalSeconds: nextConfig.minutes * 60,
            remainingSeconds: nextConfig.minutes * 60,
            running: false,
            startedAt: null,
            endsAtMs: null,
          });
        }
      } catch (cause) {
        if (storageScopeRef.current && sessionRef.current?.instanceId === completingId) {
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
    [notify],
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

  // Hydrate tenant-scoped active timer snapshot (never on /login or across tenants).
  useEffect(() => {
    if (!effectiveScope) {
      setSession(null);
      setHydratedScope(null);
      return;
    }

    try {
      const raw = sessionStorage.getItem(FOCUS_SESSION_STORAGE_KEY);
      if (raw && completedExpiredRawRef.current === raw && sessionRef.current) {
        setHydratedScope(effectiveScope);
        return;
      }
      instanceIdRef.current += 1;
      const hydrated = hydrateStoredFocusSession(raw, effectiveScope, Date.now(), instanceIdRef.current);
      if (hydrated.invalidOrMismatched) {
        sessionStorage.removeItem(FOCUS_SESSION_STORAGE_KEY);
        setSession(null);
        setHydratedScope(effectiveScope);
        return;
      }
      setSession(hydrated.session);
      setHydratedScope(effectiveScope);
      if (hydrated.expiredOnLoad && hydrated.session) {
        completedExpiredRawRef.current = raw;
        sessionRef.current = hydrated.session;
        void completeSession(false, hydrated.session);
      }
    } catch {
      setSession(null);
      setHydratedScope(effectiveScope);
    }
  }, [effectiveScope, completeSession]);

  // Persist active session scoped to the active tenant only after hydration has committed.
  useEffect(() => {
    if (!shouldPersistFocusSession(effectiveScope, hydratedScope) || !effectiveScope) return;
    try {
      if (session) sessionStorage.setItem(FOCUS_SESSION_STORAGE_KEY, serializeFocusSession(effectiveScope, session));
      else sessionStorage.removeItem(FOCUS_SESSION_STORAGE_KEY);
    } catch {
      // Non-fatal
    }
  }, [session, effectiveScope, hydratedScope]);

  // Wall-clock tick + visibility sync prevents setInterval throttling drift in background tabs.
  useEffect(() => {
    if (!effectiveScope || !session?.running || !session.endsAtMs) return;

    const syncRemaining = () => {
      if (!storageScopeRef.current) return;
      const current = sessionRef.current;
      if (!current?.running || !current.endsAtMs) return;
      const nextRemaining = Math.max(0, Math.ceil((current.endsAtMs - Date.now()) / 1000));
      if (nextRemaining <= 0) {
        setSession((prev) =>
          prev && prev.instanceId === current.instanceId
            ? { ...prev, remainingSeconds: 0, running: false, endsAtMs: null }
            : prev,
        );
        void completeSession(false, { ...current, remainingSeconds: 0, running: false, endsAtMs: null });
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
    setSession((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        remainingSeconds: prev.totalSeconds,
        running: false,
        startedAt: null,
        endsAtMs: null,
      };
    });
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
