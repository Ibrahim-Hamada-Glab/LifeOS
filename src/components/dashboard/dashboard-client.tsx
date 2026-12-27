"use client";

import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  FilePlus,
  FileText,
  FolderKanban,
  Inbox,
  ListPlus,
  Pin,
  Plus,
  Repeat,
  Sparkles,
  Timer,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { greetingForHour, type GreetingPeriod } from "@/components/dashboard/ui-utils";
import { useFocusTimer } from "@/components/focus/focus-context";
import { formatFocusDuration } from "@/components/focus/format-duration";
import { computeAllHabitStreaks, type HabitLogLike } from "@/components/habits/streak";
import { useShell } from "@/components/shell/shell-context";
import { FocusTaskButton, FocusTimeBadge, RecurrenceBadge } from "@/components/tasks/task-badges";
import { RECURRENCE_RULES, type TaskRecurrenceRule } from "@/components/tasks/types";
import { errorText } from "@/i18n/error-text";
import { useFormat } from "@/i18n/use-format";
import { apiFetch } from "@/lib/client-api";
import { currentHour, msUntilNextMinute } from "@/lib/date";

export type DashboardTask = {
  id: string;
  title: string;
  status: "todo" | "in_progress" | "done";
  priority: "low" | "medium" | "high";
  dueDate: string | null;
  projectId: string | null;
  order: number;
  recurrenceRule: TaskRecurrenceRule;
  recurrenceInterval: number;
  totalFocusMinutes: number;
};

type DashboardTaskPatchResponse = DashboardTask & {
  nextOccurrence?: DashboardTask;
};

export type DashboardHabit = {
  id: string;
  title: string;
  icon: string | null;
  color: string;
};

export type DashboardProject = {
  id: string;
  title: string;
  color: string;
  status: "active" | "on_hold" | "completed" | "archived";
  targetDate: string | null;
};

export type DashboardNote = {
  id: string;
  title: string;
  icon: string | null;
  tags: string[];
  isFavorite: boolean;
  updatedAt: string;
};

const DAY_CHECK_MS = 60_000;

// Invisible padding that makes small controls about 44px to tap without changing the layout.
const TEXT_LINK_HIT_AREA = "relative before:absolute before:-inset-x-2 before:-inset-y-3.5";
const CHECKBOX_HIT_AREA = "relative before:absolute before:-inset-2.5";

type DashboardProps = {
  today: string;
  /** When `today` ends in the active request timezone, in epoch milliseconds. */
  todayEndsAt: number;
  /** Server render timestamp in UTC epoch ms so the live header clock hydrates without mismatch. */
  initialNowMs: number;
  initialGreeting: GreetingPeriod;
  initialTasks: DashboardTask[];
  initialHabits: DashboardHabit[];
  initialHabitLogs: HabitLogLike[];
  initialProjects: DashboardProject[];
  initialNotes: DashboardNote[];
  initialTodayFocusMinutes: number;
};

const PRIORITY_RANK: Record<DashboardTask["priority"], number> = { high: 0, medium: 1, low: 2 };

function pickDashboardTask(task: DashboardTask): DashboardTask {
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    priority: task.priority,
    dueDate: task.dueDate,
    projectId: task.projectId,
    order: task.order,
    recurrenceRule: task.recurrenceRule,
    recurrenceInterval: task.recurrenceInterval,
    totalFocusMinutes: task.totalFocusMinutes,
  };
}

export function DashboardClient({
  today,
  todayEndsAt,
  initialNowMs,
  initialGreeting,
  initialTasks,
  initialHabits,
  initialHabitLogs,
  initialProjects,
  initialNotes,
  initialTodayFocusMinutes,
}: DashboardProps) {
  const { t } = useTranslation(["dashboard", "tasks", "focus", "common"]);
  const fmt = useFormat();
  const { openOverlay, setQuickTaskDueDate, toggleChat, notify } = useShell();
  const { syncTodayFocusMinutes, lastCompletedFocus } = useFocusTimer();
  const router = useRouter();
  const quickTaskId = useId();
  const quickPriorityId = useId();
  const quickRepeatId = useId();

  const [greeting, setGreeting] = useState<GreetingPeriod>(initialGreeting);
  const [nowMs, setNowMs] = useState(initialNowMs);
  const [tasks, setTasks] = useState(initialTasks);
  const [habits, setHabits] = useState(initialHabits);
  const [habitLogs, setHabitLogs] = useState(initialHabitLogs);
  const [projects, setProjects] = useState(initialProjects);
  const [notes, setNotes] = useState(initialNotes);

  // Status each task had before it was completed here, so reopening it does not lose "in progress".
  const statusBeforeDone = useRef(new Map<string, DashboardTask["status"]>());

  const [quickTitle, setQuickTitle] = useState("");
  const [quickPriority, setQuickPriority] = useState<DashboardTask["priority"]>("medium");
  const [quickRepeat, setQuickRepeat] = useState<TaskRecurrenceRule>("none");
  const [addingTask, setAddingTask] = useState(false);

  const [displayedFocusMinutes, setDisplayedFocusMinutes] = useState(initialTodayFocusMinutes);
  const seenFocusSeqRef = useRef(lastCompletedFocus?.seq ?? 0);

  useEffect(() => {
    setDisplayedFocusMinutes(initialTodayFocusMinutes);
    syncTodayFocusMinutes(initialTodayFocusMinutes);
  }, [initialTodayFocusMinutes, today, syncTodayFocusMinutes]);

  useEffect(() => setTasks(initialTasks), [initialTasks]);
  useEffect(() => setHabits(initialHabits), [initialHabits]);
  useEffect(() => setHabitLogs(initialHabitLogs), [initialHabitLogs]);
  useEffect(() => setProjects(initialProjects), [initialProjects]);
  useEffect(() => setNotes(initialNotes), [initialNotes]);
  useEffect(() => {
    if (!lastCompletedFocus || lastCompletedFocus.seq <= seenFocusSeqRef.current) return;
    seenFocusSeqRef.current = lastCompletedFocus.seq;
    setDisplayedFocusMinutes((mins) => mins + lastCompletedFocus.addedMinutes);
    if (!lastCompletedFocus.taskId) return;
    setTasks((list) =>
      list.map((task) =>
        task.id === lastCompletedFocus.taskId
          ? {
              ...task,
              totalFocusMinutes:
                lastCompletedFocus.taskTotalFocusMinutes ?? task.totalFocusMinutes + lastCompletedFocus.addedMinutes,
            }
          : task,
      ),
    );
  }, [lastCompletedFocus]);

  // Undated tasks are not listed here, so quick tasks default to the server's day, which the list uses too.
  useEffect(() => {
    setQuickTaskDueDate(today);
    return () => setQuickTaskDueDate("");
  }, [today, setQuickTaskDueDate]);

  // Reload once the day is over. Keep checking, because a browser clock ahead of the server's asks too early
  // and gets the same day back. Hidden tabs are skipped, so also check on return.
  useEffect(() => {
    const refreshIfDayEnded = () => {
      if (document.visibilityState === "visible" && Date.now() >= todayEndsAt) router.refresh();
    };
    const timer = setInterval(refreshIfDayEnded, DAY_CHECK_MS);
    document.addEventListener("visibilitychange", refreshIfDayEnded);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfDayEnded);
    };
  }, [todayEndsAt, router]);

  // Keep the Dashboard live clock, greeting, and relative timestamps synced on every minute boundary.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = () => {
      const now = new Date();
      setNowMs(now.getTime());
      setGreeting(greetingForHour(currentHour(now, fmt.timeZone)));
    };
    const scheduleNext = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (document.visibilityState === "visible") tick();
        scheduleNext();
      }, msUntilNextMinute(Date.now()));
    };

    tick();
    scheduleNext();
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        tick();
        scheduleNext();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [today, fmt.timeZone]);

  function formatLongDate(isoDate: string): string {
    const [y, m, d] = isoDate.split("-").map(Number);
    return fmt.date(new Date(y, m - 1, d), {
      weekday: "long",
      month: "long",
      day: "numeric",
      year: "numeric",
    });
  }

  function formatRelativeTime(isoTimestamp: string): string {
    const diffSec = Math.max(0, Math.floor((nowMs - Date.parse(isoTimestamp)) / 1000));
    if (Number.isNaN(diffSec)) return "";
    if (diffSec < 60) return t("time.justNow");
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return t("time.minutesAgo", { count: diffMin });
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return t("time.hoursAgo", { count: diffHr });
    const diffDays = Math.floor(diffHr / 24);
    if (diffDays < 7) return t("time.daysAgo", { count: diffDays });
    return fmt.date(isoTimestamp, { month: "short", day: "numeric" });
  }

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const todayTasks = useMemo(() => {
    const relevant = tasks.filter((task) => {
      if (!task.dueDate) return false;
      if (task.dueDate === today) return true;
      return task.dueDate < today && task.status !== "done";
    });
    return [...relevant].sort((a, b) => {
      const aDone = a.status === "done" ? 1 : 0;
      const bDone = b.status === "done" ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      const aOverdue = a.dueDate! < today ? 0 : 1;
      const bOverdue = b.dueDate! < today ? 0 : 1;
      if (aOverdue !== bOverdue) return aOverdue - bOverdue;
      const pDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      if (pDiff !== 0) return pDiff;
      return a.order - b.order;
    });
  }, [tasks, today]);

  // Single O(logs) pass for all habits
  const habitStats = useMemo(() => {
    const byId = computeAllHabitStreaks(
      habitLogs,
      habits.map((h) => h.id),
      today,
    );
    return habits.map((habit) => ({
      habit,
      stats: byId.get(habit.id) ?? { current: 0, best: 0, totalCompleted: 0, completedToday: false },
    }));
  }, [habits, habitLogs, today]);

  const habitsDoneCount = useMemo(() => habitStats.filter((item) => item.stats.completedToday).length, [habitStats]);
  const habitPct = habits.length > 0 ? Math.round((habitsDoneCount / habits.length) * 100) : 0;

  // Single O(tasks) pass grouping counts by projectId
  const activeProjects = useMemo(() => {
    const countsByProject = new Map<string, { total: number; completed: number }>();
    for (const task of tasks) {
      if (!task.projectId) continue;
      const entry = countsByProject.get(task.projectId) ?? { total: 0, completed: 0 };
      entry.total += 1;
      if (task.status === "done") entry.completed += 1;
      countsByProject.set(task.projectId, entry);
    }

    return projects
      .filter((project) => project.status === "active")
      .slice(0, 5)
      .map((project) => {
        const counts = countsByProject.get(project.id) ?? { total: 0, completed: 0 };
        const pct = counts.total > 0 ? Math.round((counts.completed / counts.total) * 100) : 0;
        return { project, total: counts.total, completed: counts.completed, pct };
      });
  }, [projects, tasks]);

  const pinnedNotes = useMemo(() => notes.filter((n) => n.isFavorite), [notes]);
  const displayedNotes = useMemo(
    () => (pinnedNotes.length > 0 ? pinnedNotes.slice(0, 6) : notes.slice(0, 5)),
    [pinnedNotes, notes],
  );
  const showingPinned = pinnedNotes.length > 0;

  async function toggleTaskDone(task: DashboardTask) {
    const previousStatus = task.status;
    const nextStatus: DashboardTask["status"] =
      previousStatus === "done" ? (statusBeforeDone.current.get(task.id) ?? "todo") : "done";
    if (previousStatus !== "done") statusBeforeDone.current.set(task.id, previousStatus);
    setTasks((list) => list.map((item) => (item.id === task.id ? { ...item, status: nextStatus } : item)));
    try {
      const response = await apiFetch<DashboardTaskPatchResponse>(`/api/tasks/${task.id}`, {
        method: "PATCH",
        body: { status: nextStatus },
      });
      const updated = pickDashboardTask(response);
      setTasks((list) => {
        const mapped = list.map((item) => (item.id === task.id ? updated : item));
        if (response.nextOccurrence && !mapped.some((item) => item.id === response.nextOccurrence!.id)) {
          return [...mapped, pickDashboardTask(response.nextOccurrence)];
        }
        return mapped;
      });
      if (response.nextOccurrence?.dueDate) {
        notify(t("tasks:notices.recurringCompleted", { date: fmt.shortDate(response.nextOccurrence.dueDate) }));
      }
    } catch {
      // Targeted single-item rollback
      setTasks((list) => list.map((item) => (item.id === task.id ? { ...item, status: previousStatus } : item)));
      notify(t("tasksCard.updateError"));
    }
  }

  async function handleQuickAddTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = quickTitle.trim();
    if (!trimmed || addingTask) return;
    setAddingTask(true);
    try {
      const created = await apiFetch<DashboardTask>("/api/tasks", {
        method: "POST",
        body: { title: trimmed, dueDate: today, priority: quickPriority, recurrenceRule: quickRepeat },
      });
      setTasks((list) => [...list, pickDashboardTask(created)]);
      setQuickTitle("");
      setQuickRepeat("none");
      notify(t("tasksCard.addedNotice"));
    } catch (cause) {
      notify(errorText(t, cause, t("tasksCard.addError")));
    } finally {
      setAddingTask(false);
    }
  }

  async function toggleHabitToday(habitId: string, currentlyCompleted: boolean) {
    const existing = habitLogs.find((l) => l.habitId === habitId && l.date === today);
    const hadEntry = Boolean(existing);
    const nextCompleted = !currentlyCompleted;

    setHabitLogs((logs) => {
      const idx = logs.findIndex((l) => l.habitId === habitId && l.date === today);
      if (idx >= 0) {
        return logs.map((l, i) => (i === idx ? { ...l, completed: nextCompleted } : l));
      }
      return [...logs, { habitId, date: today, completed: nextCompleted }];
    });

    try {
      await apiFetch("/api/habits/logs", {
        method: "PUT",
        body: { habitId, date: today, completed: nextCompleted },
      });
    } catch {
      // Targeted single-item rollback
      setHabitLogs((logs) => {
        if (!hadEntry) {
          return logs.filter((l) => !(l.habitId === habitId && l.date === today));
        }
        return logs.map((l) =>
          l.habitId === habitId && l.date === today ? { ...l, completed: currentlyCompleted } : l,
        );
      });
      notify(t("habitsCard.updateError"));
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Header & Quick Actions */}
      <header className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-4 sm:px-5">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium tracking-wide text-muted">
              <p className="uppercase">{formatLongDate(today)}</p>
              <span aria-hidden="true" className="text-line">
                •
              </span>
              <time
                dateTime={new Date(nowMs).toISOString()}
                className="inline-flex items-center gap-1 tabular-nums text-fg/80"
              >
                <Clock className="size-3 text-accent-fg" aria-hidden="true" />
                <bdi>{fmt.date(nowMs, { hour: "numeric", minute: "2-digit" })}</bdi>
              </time>
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{t(`greeting.${greeting}`)}</h1>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-bg px-2.5 py-0.5 text-xs font-medium text-muted">
                <Timer className="size-3.5 text-accent-fg" aria-hidden="true" />
                <bdi>{t("focusTodayStat", { duration: formatFocusDuration(t, displayedFocusMinutes) })}</bdi>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openOverlay("inbox")}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-line bg-bg px-3.5 text-sm font-medium hover:border-accent hover:text-accent-fg"
            >
              <Inbox className="size-4" aria-hidden="true" />
              <span>{t("actions.quickCapture")}</span>
            </button>
            <button
              type="button"
              onClick={() => openOverlay("note")}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-line bg-bg px-3.5 text-sm font-medium hover:border-accent hover:text-accent-fg"
            >
              <FilePlus className="size-4" aria-hidden="true" />
              <span>{t("actions.newNote")}</span>
            </button>
            <button
              type="button"
              onClick={() => openOverlay("task")}
              className="inline-flex h-10 items-center gap-2 rounded-lg bg-accent px-3.5 text-sm font-medium text-white hover:bg-accent-hover"
            >
              <ListPlus className="size-4" aria-hidden="true" />
              <span>{t("actions.quickTask")}</span>
            </button>
            <Link
              href={`/habits?tab=journal&date=${today}`}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-line bg-bg px-3.5 text-sm font-medium hover:border-accent hover:text-accent-fg"
            >
              <BookOpen className="size-4" aria-hidden="true" />
              <span>{t("actions.openJournal")}</span>
            </Link>
            <button
              type="button"
              onClick={toggleChat}
              className="inline-flex h-10 items-center gap-2 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3.5 text-sm font-medium text-accent-fg hover:bg-indigo-500/20"
            >
              <Sparkles className="size-4" aria-hidden="true" />
              <span>{t("actions.askAi")}</span>
            </button>
          </div>
        </div>
      </header>

      {/* 2-Column Responsive Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Card 1 — Today's Tasks */}
        <section className="flex flex-col rounded-2xl border border-line bg-surface p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="size-4 text-accent-fg" aria-hidden="true" />
              <h2 className="text-base font-semibold">{t("tasksCard.title")}</h2>
              <span className="rounded-full bg-bg px-2 py-0.5 text-xs font-medium text-muted">
                {/* bdi keeps the number first in a right-to-left layout. */}
                <bdi>{t("tasksLeft", { count: todayTasks.filter((task) => task.status !== "done").length })}</bdi>
              </span>
            </div>
            <Link
              href="/tasks"
              className={`${TEXT_LINK_HIT_AREA} inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-accent-fg`}
            >
              <span>{t("tasksCard.viewAll")}</span>
              <ArrowRight className="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
            </Link>
          </div>

          {/* Inline Quick-Add Task */}
          <form onSubmit={handleQuickAddTask} className="mb-4 flex flex-wrap items-center gap-2">
            <label htmlFor={quickTaskId} className="sr-only">
              {t("tasksCard.quickAddLabel")}
            </label>
            <input
              id={quickTaskId}
              name="title"
              type="text"
              dir="auto"
              autoComplete="off"
              maxLength={300}
              placeholder={t("tasksCard.quickAddPlaceholder")}
              value={quickTitle}
              onChange={(event) => setQuickTitle(event.target.value)}
              className="h-10 min-w-0 grow basis-52 rounded-lg border border-line bg-bg px-3 text-sm placeholder:text-muted focus:border-accent"
            />
            <div className="flex items-center gap-2">
              <label htmlFor={quickPriorityId} className="sr-only">
                {t("tasksCard.priorityLabel")}
              </label>
              <select
                id={quickPriorityId}
                name="priority"
                value={quickPriority}
                onChange={(event) => setQuickPriority(event.target.value as DashboardTask["priority"])}
                className="h-10 rounded-lg border border-line bg-bg px-2.5 text-xs font-medium text-fg"
              >
                <option value="high">{t("common:priority.high")}</option>
                <option value="medium">{t("common:priority.medium")}</option>
                <option value="low">{t("common:priority.low")}</option>
              </select>
              <label htmlFor={quickRepeatId} className="sr-only">
                {t("tasksCard.repeatLabel")}
              </label>
              <select
                id={quickRepeatId}
                name="recurrenceRule"
                value={quickRepeat}
                onChange={(event) => setQuickRepeat(event.target.value as TaskRecurrenceRule)}
                className="h-10 rounded-lg border border-line bg-bg px-2.5 text-xs font-medium text-fg"
              >
                {RECURRENCE_RULES.map((rule) => (
                  <option key={rule} value={rule}>
                    {t(`tasks:recurrence.${rule}`)}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={addingTask || !quickTitle.trim()}
                className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
              >
                <Plus className="size-4" aria-hidden="true" />
                <span>{t("common:actions.add")}</span>
              </button>
            </div>
          </form>

          <div className="flex-1">
            {todayTasks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line bg-bg/50 px-4 py-8 text-center">
                <p className="text-sm text-muted">{t("tasksCard.empty")}</p>
              </div>
            ) : (
              <ul className="space-y-1.5">
                {todayTasks.map((task) => {
                  const done = task.status === "done";
                  const overdue = !done && task.dueDate !== null && task.dueDate < today;
                  const project = task.projectId ? projectMap.get(task.projectId) : undefined;

                  return (
                    <li
                      key={task.id}
                      className="group flex items-start gap-3 rounded-xl border border-transparent bg-bg/60 px-3 py-2.5 transition-colors hover:border-line"
                    >
                      <button
                        type="button"
                        onClick={() => void toggleTaskDone(task)}
                        aria-label={
                          done
                            ? t("tasksCard.markIncomplete", { title: task.title })
                            : t("tasksCard.markComplete", { title: task.title })
                        }
                        aria-pressed={done}
                        className={`${CHECKBOX_HIT_AREA} mt-0.5 grid size-6 shrink-0 place-items-center rounded-md text-muted hover:text-accent-fg`}
                      >
                        {done ? (
                          <CheckCircle2 className="size-5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                        ) : (
                          <Circle className="size-5" aria-hidden="true" />
                        )}
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/tasks?id=${task.id}`}
                            className={`truncate text-sm font-medium hover:text-accent-fg ${
                              done ? "text-muted line-through" : "text-fg"
                            }`}
                            dir="auto"
                          >
                            {task.title}
                          </Link>
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs empty:hidden">
                          {task.priority === "high" && (
                            <span className="rounded-md border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 font-medium text-rose-800 dark:text-rose-300">
                              {t("tasksCard.highPriority")}
                            </span>
                          )}
                          {task.status === "in_progress" && (
                            <span className="rounded-md border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 font-medium text-accent-fg">
                              {t("common:status.in_progress")}
                            </span>
                          )}
                          <RecurrenceBadge rule={task.recurrenceRule} interval={task.recurrenceInterval} compact />
                          <FocusTimeBadge minutes={task.totalFocusMinutes} compact />
                          {overdue && task.dueDate && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-1.5 py-0.5 font-medium text-rose-800 dark:text-rose-300">
                              <AlertCircle className="size-3" aria-hidden="true" />
                              <span>{t("tasksCard.overdueDate", { date: fmt.shortDate(task.dueDate) })}</span>
                            </span>
                          )}
                          {project && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-surface px-1.5 py-0.5 text-muted">
                              <span
                                className="size-2 shrink-0 rounded-full"
                                style={{ backgroundColor: project.color }}
                                aria-hidden="true"
                              />
                              <span className="max-w-[120px] truncate" dir="auto">
                                {project.title}
                              </span>
                            </span>
                          )}
                        </div>
                      </div>

                      <FocusTaskButton task={task} size="sm" />
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* Card 2 — Daily Habits */}
        <section className="flex flex-col rounded-2xl border border-line bg-surface p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Repeat className="size-4 text-accent-fg" aria-hidden="true" />
              <h2 className="text-base font-semibold">{t("habitsCard.title")}</h2>
            </div>
            <Link
              href="/habits"
              className={`${TEXT_LINK_HIT_AREA} inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-accent-fg`}
            >
              <span>{t("habitsCard.viewAll")}</span>
              <ArrowRight className="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
            </Link>
          </div>

          {/* Daily Progress Bar */}
          {habitStats.length > 0 && (
            <div className="mb-4 rounded-xl bg-bg p-3">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-medium text-muted">{t("habitsCard.progressLabel")}</span>
                <span dir="ltr" className="font-semibold text-fg">
                  {habitsDoneCount} / {habits.length} ({habitPct}%)
                </span>
              </div>
              <div
                role="progressbar"
                aria-label={t("habitsCard.progressAria")}
                aria-valuenow={habitPct}
                aria-valuemin={0}
                aria-valuemax={100}
                className="h-2 w-full overflow-hidden rounded-full bg-line"
              >
                <div
                  className="h-full rounded-full bg-accent transition-[width] duration-300"
                  style={{ width: `${habitPct}%` }}
                />
              </div>
            </div>
          )}

          <div className="flex-1">
            {habitStats.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line bg-bg/50 px-4 py-8 text-center">
                <p className="text-sm text-muted">{t("habitsCard.empty")}</p>
                <Link
                  href="/habits"
                  className={`${TEXT_LINK_HIT_AREA} mt-2 inline-flex items-center gap-1 text-xs font-medium text-accent-fg hover:underline`}
                >
                  {t("habitsCard.createFirst")}
                </Link>
              </div>
            ) : (
              <ul className="space-y-2">
                {habitStats.map(({ habit, stats }) => {
                  const checked = stats.completedToday;
                  return (
                    <li key={habit.id}>
                      <button
                        type="button"
                        onClick={() => void toggleHabitToday(habit.id, checked)}
                        aria-pressed={checked}
                        className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-start transition-colors ${
                          checked
                            ? "border-emerald-500/35 bg-emerald-500/[0.08]"
                            : "border-line/70 bg-bg/60 hover:border-accent/60"
                        }`}
                      >
                        <span
                          className="grid size-6 shrink-0 place-items-center rounded-lg border transition-colors"
                          style={
                            checked
                              ? { backgroundColor: habit.color, borderColor: habit.color, color: "#ffffff" }
                              : { borderColor: habit.color }
                          }
                          aria-hidden="true"
                        >
                          {checked && <Check className="size-3.5 stroke-[3]" />}
                        </span>
                        {habit.icon && (
                          <span className="text-base leading-none" aria-hidden="true">
                            {habit.icon}
                          </span>
                        )}
                        {/* The title is only as wide as its text, so an Arabic title stays beside its icon. */}
                        <span className="flex min-w-0 flex-1">
                          <span
                            className={`truncate text-sm font-medium ${checked ? "text-muted line-through" : "text-fg"}`}
                            dir="auto"
                          >
                            {habit.title}
                          </span>
                        </span>
                        <span
                          className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${
                            stats.current > 0
                              ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                              : "bg-surface text-muted"
                          }`}
                        >
                          {stats.current > 0 && <span aria-hidden="true">🔥</span>}
                          <bdi>{t("streakDays", { count: stats.current })}</bdi>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* Card 3 — Active Projects Progress */}
        <section className="flex flex-col rounded-2xl border border-line bg-surface p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FolderKanban className="size-4 text-accent-fg" aria-hidden="true" />
              <h2 className="text-base font-semibold">{t("projectsCard.title")}</h2>
            </div>
            <Link
              href="/projects"
              className={`${TEXT_LINK_HIT_AREA} inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-accent-fg`}
            >
              <span>{t("projectsCard.viewAll")}</span>
              <ArrowRight className="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
            </Link>
          </div>

          {activeProjects.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line bg-bg/50 px-4 py-8 text-center">
              <p className="text-sm text-muted">{t("projectsCard.empty")}</p>
              <Link
                href="/projects"
                className={`${TEXT_LINK_HIT_AREA} mt-2 inline-flex items-center gap-1 text-xs font-medium text-accent-fg hover:underline`}
              >
                {t("projectsCard.startProject")}
              </Link>
            </div>
          ) : (
            <ul className="space-y-3">
              {activeProjects.map(({ project, total, completed, pct }) => {
                const pastTarget = project.targetDate !== null && project.targetDate < today && pct < 100;
                return (
                  <li key={project.id}>
                    <Link
                      href={`/projects?id=${project.id}`}
                      className="block rounded-xl border border-line/70 bg-bg/50 p-3.5 transition-colors hover:border-accent"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            className="size-3 shrink-0 rounded-full"
                            style={{ backgroundColor: project.color }}
                            aria-hidden="true"
                          />
                          <span className="truncate text-sm font-medium text-fg" dir="auto">
                            {project.title}
                          </span>
                        </div>
                        {project.targetDate && (
                          <span
                            className={`shrink-0 text-xs ${
                              pastTarget ? "font-medium text-rose-700 dark:text-rose-400" : "text-muted"
                            }`}
                          >
                            {t("projectsCard.targetDate", { date: fmt.shortDate(project.targetDate) })}
                          </span>
                        )}
                      </div>

                      <div className="mt-2.5 flex items-center gap-3">
                        <div
                          role="progressbar"
                          aria-label={t("projectsCard.progressAria", { title: project.title })}
                          aria-valuenow={pct}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          className="h-2 flex-1 overflow-hidden rounded-full bg-line"
                        >
                          <div
                            className="h-full rounded-full transition-[width] duration-300"
                            style={{ width: `${pct}%`, backgroundColor: project.color }}
                          />
                        </div>
                        <span className="shrink-0 text-xs font-medium text-muted">
                          <bdi>{t("projectTasksCount", { done: completed, count: total })}</bdi>
                        </span>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Card 4 — Pinned Notes */}
        <section className="flex flex-col rounded-2xl border border-line bg-surface p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Pin className="size-4 text-accent-fg" aria-hidden="true" />
              <h2 className="text-base font-semibold">
                {showingPinned ? t("notesCard.pinnedTitle") : t("notesCard.recentTitle")}
              </h2>
              {!showingPinned && displayedNotes.length > 0 && (
                <span className="rounded-full bg-bg px-2 py-0.5 text-xs text-muted">{t("notesCard.noPinsYet")}</span>
              )}
            </div>
            <Link
              href="/notes"
              className={`${TEXT_LINK_HIT_AREA} inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-accent-fg`}
            >
              <span>{t("notesCard.viewAll")}</span>
              <ArrowRight className="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
            </Link>
          </div>

          {displayedNotes.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line bg-bg/50 px-4 py-8 text-center">
              <p className="text-sm text-muted">{t("notesCard.empty")}</p>
              <button
                type="button"
                onClick={() => openOverlay("note")}
                className={`${TEXT_LINK_HIT_AREA} mt-2 inline-flex items-center gap-1 text-xs font-medium text-accent-fg hover:underline`}
              >
                {t("actions.newNote")}
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {displayedNotes.map((note) => (
                <li key={note.id}>
                  <Link
                    href={`/notes?id=${note.id}`}
                    className="flex items-center gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-bg"
                  >
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-bg text-base" aria-hidden="true">
                      {note.icon || <FileText className="size-4 text-muted" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="flex">
                        <span className="truncate text-sm font-medium text-fg" dir="auto">
                          {note.title}
                        </span>
                      </p>
                      {note.tags.length > 0 && (
                        <div className="mt-0.5 flex flex-wrap gap-1">
                          {note.tags.slice(0, 3).map((tag) => (
                            <span
                              key={tag}
                              className="rounded bg-indigo-500/10 px-1.5 py-0.2 text-[11px] font-medium text-accent-fg"
                              dir="auto"
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <span className="shrink-0 text-xs text-muted">{formatRelativeTime(note.updatedAt)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
