"use client";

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
import { apiFetch } from "@/lib/client-api";
import { playFocusChime } from "./chime";
import {
  computeFocusDurationMinutes,
  FOCUS_PRESETS,
  FOCUS_SESSION_STORAGE_KEY,
  hydrateStoredFocusSession,
  serializeFocusSession,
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
  dismiss: () => void;
};

const FocusTimerContext = createContext<FocusTimerContextValue | null>(null);

const SOUND_STORAGE_KEY = "lifeos.focus.sound";
const NOTIFY_STORAGE_KEY = "lifeos.focus.notifications";
const TICK_MS = 250;

/** Clears any cached focus timer from sessionStorage (called on logout). */
export function clearStoredFocusSession(): void {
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

  const [session, setSession] = useState<ActiveFocusSession | null>(null);
  const [saving, setSaving] = useState(false);
  const [todayFocusMinutes, setTodayFocusMinutes] = useState(initialTodayFocusMinutes);
  const [lastCompletedFocus, setLastCompletedFocus] = useState<CompletedFocusEvent | null>(null);
  const [soundEnabled, setSoundEnabledState] = useState(true);
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [notificationsSupported, setNotificationsSupported] = useState(false);

  const sessionRef = useRef<ActiveFocusSession | null>(null);
  sessionRef.current = session;
  const storageScopeRef = useRef<string | null>(storageScope);
  storageScopeRef.current = storageScope;
  const soundRef = useRef(soundEnabled);
  soundRef.current = soundEnabled;
  const notifyPrefRef = useRef(notificationsEnabled);
  notifyPrefRef.current = notificationsEnabled;
  const completingInstanceRef = useRef<number | null>(null);
  const instanceIdRef = useRef(0);
  const seqRef = useRef(0);
  const hydratedScopeRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    setTodayFocusMinutes(initialTodayFocusMinutes);
  }, [initialTodayFocusMinutes]);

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

      try {
        const saved = await apiFetch<SavedFocusResponse>("/api/focus", {
          method: "POST",
          body: {
            taskId: current.taskId,
            durationMinutes,
            mode: current.mode,
            startedAt,
            completedAt,
          },
        });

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
        if (notifyPrefRef.current && typeof Notification !== "undefined" && Notification.permission === "granted") {
          try {
            if (saved.mode === "focus") {
              new Notification(tRef.current("focus:notification.focusDoneTitle"), {
                body: current.taskTitle
                  ? tRef.current("focus:notification.focusDoneTaskBody", {
                      duration: durationText,
                      task: current.taskTitle,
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

        // Only update the visible timer if the user did not dismiss or switch tasks while saving.
        if (sessionRef.current?.instanceId === completingId) {
          const nextPreset: FocusPreset = current.mode === "focus" ? "short_break" : "focus";
          const nextConfig = FOCUS_PRESETS[nextPreset];
          instanceIdRef.current += 1;
          setSession({
            instanceId: instanceIdRef.current,
            taskId: current.taskId,
            taskTitle: current.taskTitle,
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
    hydratedScopeRef.current = storageScope;
    if (!storageScope) {
      setSession(null);
      return;
    }

    try {
      const raw = sessionStorage.getItem(FOCUS_SESSION_STORAGE_KEY);
      instanceIdRef.current += 1;
      const hydrated = hydrateStoredFocusSession(raw, storageScope, Date.now(), instanceIdRef.current);
      if (hydrated.invalidOrMismatched) {
        sessionStorage.removeItem(FOCUS_SESSION_STORAGE_KEY);
        setSession(null);
        return;
      }
      setSession(hydrated.session);
      if (hydrated.expiredOnLoad && hydrated.session) {
        sessionRef.current = hydrated.session;
        void completeSession(false, hydrated.session);
      }
    } catch {
      setSession(null);
    }
  }, [storageScope, completeSession]);

  // Persist active session scoped to the active tenant so soft reloads keep the timer safely.
  useEffect(() => {
    if (hydratedScopeRef.current !== storageScope || !storageScope) return;
    try {
      if (session) sessionStorage.setItem(FOCUS_SESSION_STORAGE_KEY, serializeFocusSession(storageScope, session));
      else sessionStorage.removeItem(FOCUS_SESSION_STORAGE_KEY);
    } catch {
      // Non-fatal
    }
  }, [session, storageScope]);

  // Wall-clock tick + visibility sync prevents setInterval throttling drift in background tabs.
  useEffect(() => {
    if (!storageScope || !session?.running || !session.endsAtMs) return;

    const syncRemaining = () => {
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
  }, [storageScope, session?.running, session?.endsAtMs, completeSession]);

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
    setSession((prev) => {
      if (!prev || prev.running) return prev;
      const remaining = prev.remainingSeconds > 0 ? prev.remainingSeconds : prev.totalSeconds;
      const now = Date.now();
      return {
        ...prev,
        remainingSeconds: remaining,
        running: true,
        startedAt: prev.startedAt ?? new Date(now).toISOString(),
        endsAtMs: now + remaining * 1000,
      };
    });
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
      dismiss,
    ],
  );

  return <FocusTimerContext value={value}>{children}</FocusTimerContext>;
}
