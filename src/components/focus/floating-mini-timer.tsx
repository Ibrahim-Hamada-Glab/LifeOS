"use client";

import {
  Bell,
  BellOff,
  Check,
  Pause,
  Play,
  RotateCcw,
  Timer,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useFocusTimer, type FocusPreset } from "./focus-context";

const PRESET_ORDER: FocusPreset[] = ["focus", "short_break", "long_break", "quick_1m"];

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function FloatingMiniTimer() {
  const { t } = useTranslation("focus");
  const {
    session,
    saving,
    soundEnabled,
    setSoundEnabled,
    notificationsEnabled,
    notificationsSupported,
    toggleNotifications,
    startPreset,
    pause,
    resume,
    reset,
    finishEarly,
    dismiss,
  } = useFocusTimer();

  if (!session) return null;

  const progressPct =
    session.totalSeconds > 0
      ? Math.min(100, Math.max(0, Math.round(((session.totalSeconds - session.remainingSeconds) / session.totalSeconds) * 100)))
      : 0;
  const isBreak = session.mode === "break";

  return (
    <aside
      aria-label={t("timerLabel")}
      className="fixed end-4 bottom-4 z-40 w-[calc(100vw-2rem)] max-w-xs overflow-hidden rounded-2xl border border-accent/40 bg-surface shadow-2xl"
    >
      {/* Top progress strip */}
      <div className="h-1 w-full bg-line" aria-hidden="true">
        <div
          className={`h-full transition-[width] duration-300 ${isBreak ? "bg-emerald-500" : "bg-accent"}`}
          style={{ width: `${progressPct}%` }}
        />
      </div>

      <div className="space-y-3 p-3.5">
        {/* Header: mode + task title + audio/notification/close controls */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide uppercase">
              <span
                className={`size-2 shrink-0 rounded-full ${
                  session.running
                    ? isBreak
                      ? "bg-emerald-500 motion-safe:animate-pulse"
                      : "bg-accent motion-safe:animate-pulse"
                    : "bg-muted"
                }`}
                aria-hidden="true"
              />
              <span className={isBreak ? "text-emerald-600 dark:text-emerald-400" : "text-accent-fg"}>
                {t(`modes.${session.preset}`)}
              </span>
            </div>
            <p dir="auto" className="mt-0.5 truncate text-sm font-medium text-fg">
              {session.taskTitle ?? t("generalFocus")}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => setSoundEnabled(!soundEnabled)}
              aria-label={soundEnabled ? t("controls.soundOn") : t("controls.soundOff")}
              aria-pressed={soundEnabled}
              title={soundEnabled ? t("controls.soundOn") : t("controls.soundOff")}
              className="grid size-7 place-items-center rounded-lg text-muted hover:bg-bg hover:text-fg"
            >
              {soundEnabled ? <Volume2 className="size-3.5" aria-hidden="true" /> : <VolumeX className="size-3.5" aria-hidden="true" />}
            </button>
            {notificationsSupported && (
              <button
                type="button"
                onClick={() => void toggleNotifications()}
                aria-label={notificationsEnabled ? t("controls.notificationsOn") : t("controls.notificationsOff")}
                aria-pressed={notificationsEnabled}
                title={notificationsEnabled ? t("controls.notificationsOn") : t("controls.notificationsOff")}
                className="grid size-7 place-items-center rounded-lg text-muted hover:bg-bg hover:text-fg"
              >
                {notificationsEnabled ? (
                  <Bell className="size-3.5 text-accent-fg" aria-hidden="true" />
                ) : (
                  <BellOff className="size-3.5" aria-hidden="true" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={dismiss}
              aria-label={t("controls.dismiss")}
              title={t("controls.dismiss")}
              className="grid size-7 place-items-center rounded-lg text-muted hover:bg-bg hover:text-fg"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Countdown clock + primary controls */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Timer className="size-4 shrink-0 text-accent-fg" aria-hidden="true" />
            <span dir="ltr" className="font-mono text-2xl font-semibold tracking-tight tabular-nums text-fg">
              <bdi>{formatClock(session.remainingSeconds)}</bdi>
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={saving}
              onClick={session.running ? pause : resume}
              aria-label={session.running ? t("controls.pause") : t("controls.resume")}
              title={session.running ? t("controls.pause") : t("controls.resume")}
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-accent px-2.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50"
            >
              {session.running ? (
                <>
                  <Pause className="size-3.5" aria-hidden="true" />
                  <span>{t("controls.pause")}</span>
                </>
              ) : (
                <>
                  <Play className="size-3.5" aria-hidden="true" />
                  <span>{t("controls.resume")}</span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={reset}
              aria-label={t("controls.reset")}
              title={t("controls.reset")}
              className="grid size-8 place-items-center rounded-lg border border-line bg-bg text-muted hover:border-accent hover:text-fg disabled:opacity-50"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void finishEarly()}
              aria-label={t("controls.finishEarly")}
              title={t("controls.finishEarly")}
              className="grid size-8 place-items-center rounded-lg border border-emerald-500/35 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 disabled:opacity-50 dark:text-emerald-300"
            >
              <Check className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Mode preset switcher pills */}
        <div className="flex items-center gap-1 border-t border-line pt-2.5">
          {PRESET_ORDER.map((preset) => {
            const active = session.preset === preset;
            return (
              <button
                key={preset}
                type="button"
                disabled={saving}
                aria-pressed={active}
                onClick={() => startPreset(preset)}
                className={`h-7 flex-1 rounded-md px-1.5 text-[11px] font-medium transition-colors ${
                  active
                    ? "bg-indigo-500/15 text-accent-fg"
                    : "bg-bg text-muted hover:text-fg"
                }`}
              >
                <bdi>{t(`shortPresets.${preset}`)}</bdi>
              </button>
            );
          })}
        </div>
      </div>
    </aside>
  );
}
