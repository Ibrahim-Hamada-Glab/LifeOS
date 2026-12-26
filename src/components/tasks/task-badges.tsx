"use client";

import { Pause, Play, Repeat, Timer } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useFocusTimer } from "@/components/focus/focus-context";
import { formatFocusDuration } from "@/components/focus/format-duration";
import type { TaskRecurrenceRule } from "./types";

export function RecurrenceBadge({
  rule,
  interval = 1,
  compact = false,
}: {
  rule: TaskRecurrenceRule;
  interval?: number;
  compact?: boolean;
}) {
  const { t } = useTranslation("tasks");
  if (rule === "none") return null;

  let label: string;
  if (interval > 1) {
    if (rule === "daily") label = t("recurrence.everyDays", { count: interval });
    else if (rule === "weekly") label = t("recurrence.everyWeeks", { count: interval });
    else label = t("recurrence.everyMonths", { count: interval });
  } else {
    label = t(`recurrence.${rule}`);
  }

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border border-indigo-500/25 bg-indigo-500/10 font-medium text-accent-fg ${
        compact ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-0.5 text-xs"
      }`}
    >
      <Repeat className="size-3 shrink-0" aria-hidden="true" />
      <bdi>{label}</bdi>
    </span>
  );
}

export function FocusTimeBadge({
  minutes,
  compact = false,
}: {
  minutes: number;
  compact?: boolean;
}) {
  const { t } = useTranslation(["tasks", "focus"]);
  if (minutes <= 0) return null;

  const duration = formatFocusDuration(t, minutes);
  return (
    <span
      title={t("tasks:focus.loggedTitle", { duration })}
      className={`inline-flex items-center gap-1 rounded-md border border-line bg-bg font-medium text-muted ${
        compact ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-0.5 text-xs"
      }`}
    >
      <Timer className="size-3 shrink-0 text-accent-fg" aria-hidden="true" />
      <bdi>{duration}</bdi>
    </span>
  );
}

export function FocusTaskButton({
  task,
  size = "md",
}: {
  task: { id: string; title: string };
  size?: "sm" | "md";
}) {
  const { t } = useTranslation("tasks");
  const { session, saving, startForTask, pause, resume } = useFocusTimer();

  const isActive = session?.taskId === task.id && session.mode === "focus";
  const isRunning = Boolean(isActive && session?.running);
  const label = isActive
    ? t("focus.activeAria", { title: task.title })
    : t("focus.startAria", { title: task.title });

  function handleClick() {
    if (isActive) {
      if (isRunning) pause();
      else resume();
    } else {
      startForTask(task);
    }
  }

  return (
    <button
      type="button"
      disabled={saving}
      onClick={handleClick}
      aria-label={label}
      aria-pressed={isActive}
      title={label}
      className={`grid shrink-0 place-items-center rounded-lg transition-colors disabled:opacity-50 ${
        size === "sm" ? "size-7" : "size-8"
      } ${
        isActive
          ? "bg-indigo-500/15 text-accent-fg"
          : "text-muted hover:bg-indigo-500/10 hover:text-accent-fg"
      }`}
    >
      {isRunning ? (
        <Pause className="size-3.5" aria-hidden="true" />
      ) : (
        <Play className="size-3.5" aria-hidden="true" />
      )}
    </button>
  );
}
