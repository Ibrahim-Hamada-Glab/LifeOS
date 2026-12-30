"use client";

import { ExternalLink, Pause, Play, Repeat, Timer } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTimer } from "@/components/focus/focus-context";
import { formatFocusDuration } from "@/components/focus/format-duration";
import type { TaskLink } from "@/services/integrations/source-links";
import type { TaskRecurrenceRule } from "./types";

type TaskLinksContextValue = {
  links: Record<string, TaskLink>;
  updateLink: (taskId: string, link: TaskLink) => void;
};

const TaskLinksContext = createContext<TaskLinksContextValue>({
  links: {},
  updateLink: () => {},
});

/** Gives the badges the synced work items. Pages pass null for guests. */
export function TaskLinksProvider({ links, children }: { links: Record<string, TaskLink> | null; children: ReactNode }) {
  const [overrides, setOverrides] = useState<Record<string, TaskLink>>({});

  useEffect(() => {
    setOverrides({});
  }, [links]);

  const updateLink = useCallback((taskId: string, link: TaskLink) => {
    setOverrides((prev) => ({ ...prev, [taskId]: link }));
  }, []);

  const value = useMemo<TaskLinksContextValue>(
    () => ({ links: { ...(links ?? {}), ...overrides }, updateLink }),
    [links, overrides, updateLink],
  );

  return <TaskLinksContext value={value}>{children}</TaskLinksContext>;
}

export function useTaskLinks(): Record<string, TaskLink> {
  return useContext(TaskLinksContext).links;
}

export function useUpdateTaskLink(): (taskId: string, link: TaskLink) => void {
  return useContext(TaskLinksContext).updateLink;
}

export function ExternalLinkBadge({
  taskId,
  compact = false,
  hideState = false,
}: {
  taskId: string;
  compact?: boolean;
  hideState?: boolean;
}) {
  const { t } = useTranslation("tasks");
  const link = useContext(TaskLinksContext).links[taskId];
  if (!link) return null;

  const isAdo = link.provider === "azure_devops";
  const showState = isAdo && !hideState && Boolean(link.state);
  const label =
    link.provider === "azure_devops"
      ? hideState
        ? t("externalLink.azureDevOpsOpen", { number: link.number })
        : t("externalLink.azureDevOps", { number: link.number, state: link.state })
      : t(`externalLink.${link.provider}`);
  const stateColor = isAdo && !hideState ? link.metadata?.stateColor : undefined;
  const className = `inline-flex items-center gap-1 rounded-md border border-line bg-bg font-medium text-muted ${
    compact ? "px-1.5 py-0.5 text-[11px]" : "px-2 py-0.5 text-xs"
  }`;
  const content = isAdo ? (
    <>
      {stateColor && (
        <span
          className="size-2 shrink-0 rounded-full"
          style={{ backgroundColor: stateColor }}
          aria-hidden="true"
        />
      )}
      <bdi dir="ltr">#{link.number}</bdi>
      {showState && (
        <>
          <span aria-hidden="true">·</span>
          <bdi dir="auto" className="max-w-[120px] truncate">
            {link.state}
          </bdi>
        </>
      )}
    </>
  ) : (
    <bdi dir="ltr">{link.provider === "teams" ? "Teams" : "Outlook"}</bdi>
  );
  // A captured email or message may have no address to open.
  if (!link.url) return <span className={className}>{content}</span>;
  return (
    <a
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      title={label}
      aria-label={label}
      className={`${className} hover:text-accent-fg`}
    >
      <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
      {content}
    </a>
  );
}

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
      className={`inline-flex items-center gap-1 rounded-md border border-accent/25 bg-accent/10 font-medium text-accent-fg ${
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
          ? "bg-accent/15 text-accent-fg"
          : "text-muted hover:bg-accent/10 hover:text-accent-fg"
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
