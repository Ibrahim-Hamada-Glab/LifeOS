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
import { formatFocusDuration } from "./format-duration";

export type FocusPreset = "focus" | "short_break" | "long_break" | "quick_1m";
export type FocusMode = "focus" | "break";

export const FOCUS_PRESETS: Record<FocusPreset, { minutes: number; mode: FocusMode }> = {
  focus: { minutes: 25, mode: "focus" },
  short_break: { minutes: 5, mode: "break" },
  long_break: { minutes: 15, mode: "break" },
  quick_1m: { minutes: 1, mode: "focus" },
};

export type ActiveFocusSession = {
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
const SESSION_STORAGE_KEY = "lifeos.focus.active";
const TICK_MS = 250;

function isValidPreset(value: unknown): value is FocusPreset {
  return typeof value === "string" && value in FOCUS_PRESETS;
}

export function useFocusTimer(): FocusTimerContextValue {
  const ctx = useContext(FocusTimerContext);
  if (!ctx) throw new Error("useFocusTimer must be used inside FocusProvider");
  return ctx;
}

export function FocusProvider({
  initialTodayFocusMinutes,
  children,
}: {
  initialTodayFocusMinutes: number;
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
  const soundRef = useRef(soundEnabled);
  soundRef.current = soundEnabled;
  const notifyPrefRef = useRef(notificationsEnabled);
  notifyPrefRef.current = notificationsEnabled;
  const completingRef = useRef(false);
  const seqRef = useRef(0);
  const hydratedRef = useRef(false);

  useEffect(() => {
    setTodayFocusMinutes(initialTodayFocusMinutes);
  }, [initialTodayFocusMinutes]);

  // Hydrate browser-only preferences and any in-progress timer snapshot after mount.
  useEffect(() => {
    hydratedRef.current = true;
    try {
      const savedSound = localStorage.getItem(SOUND_STORAGE_KEY);
      if (savedSound === "false") setSoundEnabledState(false);

      const supported = typeof Notification !== "undefined";
      setNotificationsSupported(supported);
      const savedNotify = localStorage.getItem(NOTIFY_STORAGE_KEY);
      if (supported && savedNotify === "true" && Notification.permission === "granted") {
        setNotificationsEnabled(true);
      }

      const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ActiveFocusSession>;
        if (isValidPreset(parsed.preset) && typeof parsed.totalSeconds === "number" && parsed.totalSeconds > 0) {
          const presetInfo = FOCUS_PRESETS[parsed.preset];
          const running = Boolean(parsed.running && typeof parsed.endsAtMs === "number");
          const remainingSeconds =
            running && typeof parsed.endsAtMs === "number"
              ? Math.max(0, Math.ceil((parsed.endsAtMs - Date.now()) / 1000))
              : Math.max(0, Math.min(parsed.totalSeconds, Number(parsed.remainingSeconds ?? parsed.totalSeconds)));
          setSession({
            taskId: typeof parsed.taskId === "string" ? parsed.taskId : null,
            taskTitle: typeof parsed.taskTitle === "string" ? parsed.taskTitle : null,
            preset: parsed.preset,
            mode: presetInfo.mode,
            totalSeconds: parsed.totalSeconds,
            remainingSeconds,
            running: running && remainingSeconds > 0,
            startedAt: typeof parsed.startedAt === "string" ? parsed.startedAt : null,
            endsAtMs: running && remainingSeconds > 0 ? (parsed.endsAtMs ?? null) : null,
          });
        }
      }
    } catch {
      // Ignore storage access errors in restricted browsing contexts.
    }
  }, []);

  // Persist active session to sessionStorage so soft reloads keep the timer.
  useEffect(() => {
    if (!hydratedRef.current) return;
    try {
      if (session) sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
      else sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {
      // Non-fatal
    }
  }, [session]);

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
    async (early: boolean) => {
      const current = sessionRef.current;
      if (!current || completingRef.current) return;
      completingRef.current = true;
      setSaving(true);

      const now = Date.now();
      const remaining =
        current.running && current.endsAtMs
          ? Math.max(0, Math.ceil((current.endsAtMs - now) / 1000))
          : current.remainingSeconds;
      const elapsedSeconds = early ? Math.max(0, current.totalSeconds - remaining) : current.totalSeconds;
      const durationMinutes = Math.max(1, Math.round(elapsedSeconds / 60));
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

        // Prepare the next complementary preset paused so the user can start it with one click.
        const nextPreset: FocusPreset = current.mode === "focus" ? "short_break" : "focus";
        const nextConfig = FOCUS_PRESETS[nextPreset];
        setSession({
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
      } catch (cause) {
        // Keep the timer paused so the user can retry saving without losing elapsed progress.
        setSession((prev) =>
          prev ? { ...prev, running: false, remainingSeconds: remaining, endsAtMs: null } : null,
        );
        notify(errorText(tRef.current, cause, tRef.current("focus:notices.saveError")));
      } finally {
        completingRef.current = false;
        setSaving(false);
      }
    },
    [notify],
  );

  // Wall-clock tick + visibility sync prevents setInterval throttling drift in background tabs.
  useEffect(() => {
    if (!session?.running || !session.endsAtMs) return;

    const syncRemaining = () => {
      const current = sessionRef.current;
      if (!current?.running || !current.endsAtMs) return;
      const nextRemaining = Math.max(0, Math.ceil((current.endsAtMs - Date.now()) / 1000));
      if (nextRemaining <= 0) {
        setSession((prev) => (prev ? { ...prev, remainingSeconds: 0, running: false, endsAtMs: null } : null));
        void completeSession(false);
      } else if (nextRemaining !== current.remainingSeconds) {
        setSession((prev) => (prev ? { ...prev, remainingSeconds: nextRemaining } : null));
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
  }, [session?.running, session?.endsAtMs, completeSession]);

  const startForTask = useCallback((task: { id: string; title: string }, preset: FocusPreset = "focus") => {
    const config = FOCUS_PRESETS[preset];
    const totalSeconds = config.minutes * 60;
    const now = Date.now();
    setSession({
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
    const config = FOCUS_PRESETS[preset];
    const totalSeconds = config.minutes * 60;
    const now = Date.now();
    setSession((prev) => ({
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
