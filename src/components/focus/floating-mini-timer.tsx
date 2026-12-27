"use client";

import {
  Bell,
  BellOff,
  Check,
  GripHorizontal,
  Pause,
  Play,
  RotateCcw,
  Timer,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTimer, type FocusPreset } from "./focus-context";
import {
  clampTimerPosition,
  FOCUS_POSITION_STORAGE_KEY,
  formatClock,
  isLocalStorageEvent,
  nextTimerCornerPosition,
  parseStoredTimerPosition,
  serializeTimerPosition,
  type TimerPosition,
} from "./focus-state";

const PRESET_ORDER: FocusPreset[] = ["focus", "short_break", "long_break", "quick_1m"];
const DRAG_THRESHOLD_PX = 4;
const KEYBOARD_STEP_PX = 24;
const KEYBOARD_FAST_STEP_PX = 64;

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

  const panelRef = useRef<HTMLElement | null>(null);
  const [position, setPosition] = useState<TimerPosition | null>(null);
  const [dragging, setDragging] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const announceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    offsetX: number;
    offsetY: number;
    panelWidth: number;
    panelHeight: number;
    moved: boolean;
    captured: boolean;
    fromHandleButton: boolean;
    lastPosition: TimerPosition | null;
  } | null>(null);
  const windowDragCleanupRef = useRef<(() => void) | null>(null);
  const positionRef = useRef<TimerPosition | null>(null);
  positionRef.current = position;
  const suppressHandleClickRef = useRef(false);
  const suppressResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const announce = useCallback((message: string) => {
    setAnnouncement(message);
    if (announceTimerRef.current) clearTimeout(announceTimerRef.current);
    announceTimerRef.current = setTimeout(() => setAnnouncement(""), 1200);
  }, []);

  const persistPosition = useCallback((next: TimerPosition | null) => {
    setPosition(next);
    try {
      if (next) localStorage.setItem(FOCUS_POSITION_STORAGE_KEY, serializeTimerPosition(next));
      else localStorage.removeItem(FOCUS_POSITION_STORAGE_KEY);
    } catch {
      // Non-fatal
    }
  }, []);

  const clampCurrentPanel = useCallback((x: number, y: number): TimerPosition => {
    const el = panelRef.current;
    const width = el?.offsetWidth ?? 320;
    const height = el?.offsetHeight ?? 180;
    return clampTimerPosition(x, y, width, height, window.innerWidth, window.innerHeight);
  }, []);

  const cancelActiveDrag = useCallback(() => {
    windowDragCleanupRef.current?.();
    windowDragCleanupRef.current = null;
    const active = dragRef.current;
    dragRef.current = null;
    if (active?.captured) {
      try {
        panelRef.current?.releasePointerCapture(active.pointerId);
      } catch {
        // Non-fatal when element already unmounted or capture already released
      }
    }
    setDragging(false);
  }, []);

  useEffect(
    () => () => {
      cancelActiveDrag();
      if (announceTimerRef.current) clearTimeout(announceTimerRef.current);
      if (suppressResetTimerRef.current) clearTimeout(suppressResetTimerRef.current);
    },
    [cancelActiveDrag],
  );

  // Hydrate saved floating timer position from localStorage once after mount and keep it synced across tabs.
  useEffect(() => {
    setHydrated(true);
    try {
      const saved = parseStoredTimerPosition(localStorage.getItem(FOCUS_POSITION_STORAGE_KEY));
      if (saved) setPosition(saved);
    } catch {
      // Non-fatal
    }
    const onStorage = (event: StorageEvent) => {
      let localStore: Storage | null = null;
      try {
        localStore = window.localStorage;
      } catch {
        localStore = null;
      }
      if (!isLocalStorageEvent(event.storageArea, localStore)) return;
      if (event.key === null) {
        setPosition(null);
        return;
      }
      if (event.key !== FOCUS_POSITION_STORAGE_KEY) return;
      // Clamp incoming coordinates in-memory for this viewport without overwriting another tab's stored position.
      const parsed = parseStoredTimerPosition(event.newValue);
      setPosition(parsed ? clampCurrentPanel(parsed.x, parsed.y) : null);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [clampCurrentPanel]);

  // Clear any in-flight drag when the panel hides, and keep saved positions clamped inside the current viewport.
  const hasSession = Boolean(session);
  const hasPosition = position !== null;
  useEffect(() => {
    if (!hasSession) {
      cancelActiveDrag();
      return;
    }
    if (!hasPosition) return;
    const reclamp = () => {
      const current = positionRef.current;
      if (!current) return;
      const clamped = clampCurrentPanel(current.x, current.y);
      if (clamped.x !== current.x || clamped.y !== current.y) {
        // Re-clamp in-memory on resize/hydration so shrinking one tab does not clobber larger-viewport coordinates.
        setPosition(clamped);
      }
    };
    reclamp();
    window.addEventListener("resize", reclamp);
    return () => window.removeEventListener("resize", reclamp);
  }, [hasSession, hasPosition, clampCurrentPanel, cancelActiveDrag]);

  const completeDragByPointerId = useCallback(
    (pointerId: number) => {
      const active = dragRef.current;
      if (!active || active.pointerId !== pointerId) return;
      windowDragCleanupRef.current?.();
      windowDragCleanupRef.current = null;
      dragRef.current = null;
      if (active.moved) {
        if (active.fromHandleButton) {
          suppressHandleClickRef.current = true;
          if (suppressResetTimerRef.current) clearTimeout(suppressResetTimerRef.current);
          suppressResetTimerRef.current = setTimeout(() => {
            suppressHandleClickRef.current = false;
            suppressResetTimerRef.current = null;
          }, 0);
        }
        setDragging(false);
        const finalPosition = active.lastPosition ?? positionRef.current;
        if (finalPosition) persistPosition(finalPosition);
      }
    },
    [persistPosition],
  );

  const handlePointerDown = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (!event.isPrimary || event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      const control = target?.closest("button, input, select, textarea, a");
      const isDragHandleButton = Boolean(control?.hasAttribute("data-drag-handle"));
      if (control && !isDragHandleButton) return;

      const panel = panelRef.current;
      if (!panel) return;
      cancelActiveDrag();
      suppressHandleClickRef.current = false;
      if (suppressResetTimerRef.current) {
        clearTimeout(suppressResetTimerRef.current);
        suppressResetTimerRef.current = null;
      }

      const rect = panel.getBoundingClientRect();
      dragRef.current = {
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
        panelWidth: rect.width,
        panelHeight: rect.height,
        moved: false,
        captured: false,
        fromHandleButton: isDragHandleButton,
        lastPosition: null,
      };

      // Defer setPointerCapture until DRAG_THRESHOLD_PX is crossed so pointer taps on the grip button still fire click.
      const onWindowPointerMove = (moveEvent: globalThis.PointerEvent) => {
        const active = dragRef.current;
        if (!active || active.pointerId !== moveEvent.pointerId) return;
        const dx = moveEvent.clientX - active.startClientX;
        const dy = moveEvent.clientY - active.startClientY;
        if (!active.moved) {
          if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
          active.moved = true;
          setDragging(true);
          try {
            panelRef.current?.setPointerCapture(moveEvent.pointerId);
            active.captured = true;
          } catch {
            // Non-fatal in synthetic environments
          }
        }
        const clamped = clampTimerPosition(
          moveEvent.clientX - active.offsetX,
          moveEvent.clientY - active.offsetY,
          active.panelWidth,
          active.panelHeight,
          window.innerWidth,
          window.innerHeight,
        );
        active.lastPosition = clamped;
        setPosition(clamped);
      };

      const onWindowPointerEnd = (endEvent: globalThis.PointerEvent) => {
        completeDragByPointerId(endEvent.pointerId);
      };

      window.addEventListener("pointermove", onWindowPointerMove);
      window.addEventListener("pointerup", onWindowPointerEnd);
      window.addEventListener("pointercancel", onWindowPointerEnd);
      windowDragCleanupRef.current = () => {
        window.removeEventListener("pointermove", onWindowPointerMove);
        window.removeEventListener("pointerup", onWindowPointerEnd);
        window.removeEventListener("pointercancel", onWindowPointerEnd);
      };
    },
    [cancelActiveDrag, completeDragByPointerId],
  );

  const handleLostPointerCapture = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      completeDragByPointerId(event.pointerId);
    },
    [completeDragByPointerId],
  );

  // Single click on the grip handle (without dragging) cycles cleanly between viewport corners.
  const handleCycleCorner = useCallback(() => {
    if (suppressHandleClickRef.current) {
      suppressHandleClickRef.current = false;
      return;
    }
    const panel = panelRef.current;
    if (!panel) return;
    const rect = panel.getBoundingClientRect();
    const current: TimerPosition = positionRef.current ?? { x: Math.round(rect.left), y: Math.round(rect.top) };
    const next = nextTimerCornerPosition(current, rect.width, rect.height, window.innerWidth, window.innerHeight);
    persistPosition(next);
    announce(t("position.movedCorner"));
  }, [persistPosition, announce, t]);

  const handleHandleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>) => {
      const step = event.shiftKey ? KEYBOARD_FAST_STEP_PX : KEYBOARD_STEP_PX;
      const panel = panelRef.current;
      if (!panel) return;

      if (event.key === "Home") {
        event.preventDefault();
        persistPosition(null);
        announce(t("position.reset"));
        return;
      }

      let dx = 0;
      let dy = 0;
      let announceKey: "movedLeft" | "movedRight" | "movedUp" | "movedDown" | null = null;
      if (event.key === "ArrowLeft") {
        dx = -step;
        announceKey = "movedLeft";
      } else if (event.key === "ArrowRight") {
        dx = step;
        announceKey = "movedRight";
      } else if (event.key === "ArrowUp") {
        dy = -step;
        announceKey = "movedUp";
      } else if (event.key === "ArrowDown") {
        dy = step;
        announceKey = "movedDown";
      } else {
        return;
      }

      event.preventDefault();
      const rect = panel.getBoundingClientRect();
      const base = positionRef.current ?? { x: rect.left, y: rect.top };
      const next = clampTimerPosition(
        base.x + dx,
        base.y + dy,
        rect.width,
        rect.height,
        window.innerWidth,
        window.innerHeight,
      );
      persistPosition(next);
      announce(t(`position.${announceKey}`));
    },
    [persistPosition, announce, t],
  );

  if (!session) {
    return (
      <div className="sr-only" aria-live="polite">
        {announcement}
      </div>
    );
  }

  const progressPct =
    session.totalSeconds > 0
      ? Math.min(100, Math.max(0, Math.round(((session.totalSeconds - session.remainingSeconds) / session.totalSeconds) * 100)))
      : 0;
  const isBreak = session.mode === "break";

  return (
    <>
      <div className="sr-only" aria-live="polite">
        {announcement}
      </div>
      <aside
        ref={panelRef}
        aria-label={t("timerLabel")}
        onPointerDown={handlePointerDown}
        onLostPointerCapture={handleLostPointerCapture}
        style={{
          ...(position ? { left: `${position.x}px`, top: `${position.y}px` } : {}),
          WebkitUserSelect: "none",
          userSelect: "none",
        }}
        className={`fixed z-40 w-[calc(100vw-2rem)] max-w-xs overflow-hidden rounded-2xl border border-accent/40 bg-surface shadow-2xl touch-none ${
          position ? "" : "end-4 bottom-4"
        } ${dragging ? "cursor-grabbing ring-2 ring-accent/50" : "cursor-grab"}`}
      >
        {/* Top progress strip */}
        <div className="h-1 w-full bg-line" aria-hidden="true">
          <div
            className={`h-full transition-[width] duration-300 ${isBreak ? "bg-emerald-500" : "bg-accent"}`}
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div className="space-y-3 p-3.5">
          {/* Header: drag region + dedicated accessible drag handle + audio/notification/close controls */}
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
              {hydrated && (
                <button
                  type="button"
                  data-drag-handle="true"
                  onClick={handleCycleCorner}
                  onKeyDown={handleHandleKeyDown}
                  aria-label={t("controls.dragHandle")}
                  title={t("controls.dragHandle")}
                  style={{ WebkitUserSelect: "none", userSelect: "none" }}
                  className={`grid size-7 place-items-center rounded-lg text-muted touch-none hover:bg-bg hover:text-fg ${
                    dragging ? "cursor-grabbing text-accent-fg" : "cursor-grab"
                  }`}
                >
                  <GripHorizontal className="size-3.5" aria-hidden="true" />
                </button>
              )}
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
    </>
  );
}
