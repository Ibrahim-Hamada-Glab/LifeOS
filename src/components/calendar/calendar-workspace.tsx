"use client";

import {
  BookOpen,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  ExternalLink,
  Loader2,
  Plus,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { isDateRangeCovered, mergeDateRanges, type IsoDateRange } from "@/components/calendar/date-ranges";
import { formatShortDate } from "@/components/dashboard/ui-utils";
import type { JournalEntryItem } from "@/components/habits/daily-journal";
import { extractJournalPreview } from "@/components/habits/journal-markdown";
import { useShell } from "@/components/shell/shell-context";
import { apiFetch } from "@/lib/client-api";
import { addDays, toLocalDate } from "@/lib/date";

export type CalendarTask = {
  id: string;
  title: string;
  status: "todo" | "in_progress" | "done";
  priority: "low" | "medium" | "high";
  dueDate: string | null;
  projectId: string | null;
  order: number;
};

export type CalendarJournalSummary = {
  id: string;
  date: string;
  preview: string;
  mood: string | null;
};

export type CalendarProject = {
  id: string;
  title: string;
  color: string;
};

type CalendarViewMode = "month" | "week";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const PRIORITY_STYLES: Record<
  CalendarTask["priority"],
  { label: string; chip: string; dot: string; border: string }
> = {
  high: {
    label: "High",
    chip: "border-rose-500/35 bg-rose-500/15 text-rose-800 dark:text-rose-200",
    dot: "bg-rose-500",
    border: "border-s-rose-500",
  },
  medium: {
    label: "Medium",
    chip: "border-amber-500/35 bg-amber-500/15 text-amber-800 dark:text-amber-200",
    dot: "bg-amber-500",
    border: "border-s-amber-500",
  },
  low: {
    label: "Low",
    chip: "border-sky-500/35 bg-sky-500/15 text-sky-800 dark:text-sky-200",
    dot: "bg-sky-500",
    border: "border-s-sky-500",
  },
};

function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function getMonthGridDates(anchorIso: string): { iso: string; inMonth: boolean; dayNum: number }[] {
  const anchor = parseIsoDate(anchorIso);
  const year = anchor.getFullYear();
  const month = anchor.getMonth();
  const firstOfMonth = new Date(year, month, 1);
  const startOffset = firstOfMonth.getDay();
  const gridStart = new Date(year, month, 1 - startOffset);

  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const totalCells = startOffset + daysInMonth > 35 ? 42 : 35;

  const cells: { iso: string; inMonth: boolean; dayNum: number }[] = [];
  for (let i = 0; i < totalCells; i += 1) {
    const current = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    cells.push({
      iso: toLocalDate(current),
      inMonth: current.getMonth() === month,
      dayNum: current.getDate(),
    });
  }
  return cells;
}

function getWeekDates(anchorIso: string): { iso: string; weekday: string; dayNum: number; monthShort: string }[] {
  const anchor = parseIsoDate(anchorIso);
  const startOfWeek = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - anchor.getDay());
  const fmtMonth = new Intl.DateTimeFormat("en-US", { month: "short" });
  const days: { iso: string; weekday: string; dayNum: number; monthShort: string }[] = [];
  for (let i = 0; i < 7; i += 1) {
    const d = new Date(startOfWeek.getFullYear(), startOfWeek.getMonth(), startOfWeek.getDate() + i);
    days.push({
      iso: toLocalDate(d),
      weekday: WEEKDAYS[i],
      dayNum: d.getDate(),
      monthShort: fmtMonth.format(d),
    });
  }
  return days;
}

function shiftMonth(iso: string, delta: number): string {
  const d = parseIsoDate(iso);
  return toLocalDate(new Date(d.getFullYear(), d.getMonth() + delta, 1));
}

function formatMonthTitle(iso: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric" }).format(parseIsoDate(iso));
}

function formatFullDate(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(parseIsoDate(iso));
}

export function CalendarWorkspace({
  today,
  initialRange,
  initialTasks,
  initialJournals,
  initialProjects,
}: {
  today: string;
  initialRange: { from: string; to: string };
  initialTasks: CalendarTask[];
  initialJournals: CalendarJournalSummary[];
  initialProjects: CalendarProject[];
}) {
  const { notify } = useShell();
  const addTitleId = useId();
  const addPriorityId = useId();
  const addProjectId = useId();

  const [tasks, setTasks] = useState<CalendarTask[]>(initialTasks);
  const [journals, setJournals] = useState<CalendarJournalSummary[]>(initialJournals);
  const [projects, setProjects] = useState<CalendarProject[]>(initialProjects);

  const [view, setView] = useState<CalendarViewMode>("month");
  const [cursorDate, setCursorDate] = useState(today);
  const [selectedDate, setSelectedDate] = useState(today);
  const [loadingRange, setLoadingRange] = useState(false);

  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskPriority, setNewTaskPriority] = useState<CalendarTask["priority"]>("medium");
  const [newTaskProject, setNewTaskProject] = useState("");
  const [adding, setAdding] = useState(false);

  const [refreshGen, setRefreshGen] = useState(0);
  const loadedRangesRef = useRef<IsoDateRange[]>([initialRange]);
  const refreshGenRef = useRef(0);
  const inFlightKeysRef = useRef<Set<string>>(new Set());
  const inFlightCountRef = useRef(0);
  const initialMountRef = useRef(true);

  useEffect(() => {
    setTasks(initialTasks);
    setJournals(initialJournals);
    loadedRangesRef.current = [initialRange];
    inFlightKeysRef.current.clear();
    if (initialMountRef.current) {
      initialMountRef.current = false;
      return;
    }
    // Bump refresh generation so router.refresh() refetches the currently viewed month outside initialRange
    refreshGenRef.current += 1;
    setRefreshGen(refreshGenRef.current);
  }, [initialTasks, initialJournals, initialRange]);
  useEffect(() => setProjects(initialProjects), [initialProjects]);

  const monthCells = useMemo(() => getMonthGridDates(cursorDate), [cursorDate]);
  const weekDays = useMemo(() => getWeekDates(cursorDate), [cursorDate]);

  const visibleBounds = useMemo(() => {
    if (view === "month") {
      return { from: monthCells[0].iso, to: monthCells[monthCells.length - 1].iso };
    }
    return { from: weekDays[0].iso, to: weekDays[weekDays.length - 1].iso };
  }, [view, monthCells, weekDays]);

  const ensureRangeLoaded = useCallback(
    async (from: string, to: string, generation: number) => {
      const target: IsoDateRange = { from, to };
      if (isDateRangeCovered(loadedRangesRef.current, target)) return;

      const key = `${generation}:${from}:${to}`;
      if (inFlightKeysRef.current.has(key)) return;
      inFlightKeysRef.current.add(key);
      inFlightCountRef.current += 1;
      setLoadingRange(true);

      try {
        const [fetchedTasks, fetchedJournals] = await Promise.all([
          apiFetch<CalendarTask[]>(`/api/tasks?${new URLSearchParams({ dueFrom: from, dueTo: to })}`),
          apiFetch<JournalEntryItem[]>(`/api/journal?${new URLSearchParams({ from, to })}`),
        ]);
        // Only ignore results from before a full router.refresh(); keep all in-session navigations
        if (generation !== refreshGenRef.current) return;

        setTasks((prev) => {
          const byId = new Map(prev.map((t) => [t.id, t]));
          for (const t of fetchedTasks) {
            byId.set(t.id, {
              id: t.id,
              title: t.title,
              status: t.status,
              priority: t.priority,
              dueDate: t.dueDate,
              projectId: t.projectId,
              order: t.order,
            });
          }
          return [...byId.values()];
        });

        setJournals((prev) => {
          const byDate = new Map(prev.map((j) => [j.date, j]));
          for (const entry of fetchedJournals) {
            byDate.set(entry.date, {
              id: entry.id,
              date: entry.date,
              preview: extractJournalPreview(entry.content),
              mood: entry.mood,
            });
          }
          return [...byDate.values()];
        });

        // Merge only overlapping/adjacent ranges so skipped months stay unfetched and will load when visited
        loadedRangesRef.current = mergeDateRanges(loadedRangesRef.current, target);
      } catch {
        if (generation === refreshGenRef.current) {
          notify("Could not load calendar items for this range.");
        }
      } finally {
        inFlightKeysRef.current.delete(key);
        inFlightCountRef.current = Math.max(0, inFlightCountRef.current - 1);
        if (inFlightCountRef.current === 0) setLoadingRange(false);
      }
    },
    [notify],
  );

  useEffect(() => {
    void ensureRangeLoaded(visibleBounds.from, visibleBounds.to, refreshGen);
  }, [visibleBounds.from, visibleBounds.to, refreshGen, ensureRangeLoaded]);

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const tasksByDate = useMemo(() => {
    const map = new Map<string, CalendarTask[]>();
    for (const task of tasks) {
      if (!task.dueDate) continue;
      const list = map.get(task.dueDate) ?? [];
      list.push(task);
      map.set(task.dueDate, list);
    }
    return map;
  }, [tasks]);

  const journalByDate = useMemo(() => {
    const map = new Map<string, CalendarJournalSummary>();
    for (const entry of journals) {
      if (entry.preview.length > 0 || entry.mood) {
        map.set(entry.date, entry);
      }
    }
    return map;
  }, [journals]);

  const headerRangeLabel = useMemo(() => {
    if (view === "month") return formatMonthTitle(cursorDate);
    const start = weekDays[0];
    const end = weekDays[6];
    const year = parseIsoDate(end.iso).getFullYear();
    return `${start.monthShort} ${start.dayNum} – ${end.monthShort} ${end.dayNum}, ${year}`;
  }, [view, cursorDate, weekDays]);

  const selectedDayTasks = useMemo(() => tasksByDate.get(selectedDate) ?? [], [tasksByDate, selectedDate]);
  const selectedDayJournal = useMemo(() => journalByDate.get(selectedDate) ?? null, [journalByDate, selectedDate]);

  function navigate(delta: -1 | 1) {
    if (view === "month") {
      setCursorDate((prev) => shiftMonth(prev, delta));
    } else {
      const next = addDays(cursorDate, delta * 7);
      setCursorDate(next);
      setSelectedDate(next);
    }
  }

  function jumpToToday() {
    setCursorDate(today);
    setSelectedDate(today);
  }

  async function toggleTask(task: CalendarTask) {
    const previousStatus = task.status;
    const nextStatus: CalendarTask["status"] = task.status === "done" ? "todo" : "done";
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: nextStatus } : t)));
    try {
      const updated = await apiFetch<CalendarTask>(`/api/tasks/${task.id}`, {
        method: "PATCH",
        body: { status: nextStatus },
      });
      setTasks((prev) =>
        prev.map((t) =>
          t.id === task.id
            ? {
                id: updated.id,
                title: updated.title,
                status: updated.status,
                priority: updated.priority,
                dueDate: updated.dueDate,
                projectId: updated.projectId,
                order: updated.order,
              }
            : t,
        ),
      );
    } catch {
      // Targeted single-item rollback
      setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: previousStatus } : t)));
      notify("Could not update task.");
    }
  }

  async function handleAddTaskForDay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = newTaskTitle.trim();
    if (!trimmed || adding) return;
    setAdding(true);
    try {
      const created = await apiFetch<CalendarTask>("/api/tasks", {
        method: "POST",
        body: {
          title: trimmed,
          dueDate: selectedDate,
          priority: newTaskPriority,
          projectId: newTaskProject || null,
        },
      });
      setTasks((prev) => [
        ...prev,
        {
          id: created.id,
          title: created.title,
          status: created.status,
          priority: created.priority,
          dueDate: created.dueDate,
          projectId: created.projectId,
          order: created.order,
        },
      ]);
      setNewTaskTitle("");
      notify(`Task scheduled for ${formatShortDate(selectedDate)}`);
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "Could not add task.");
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      {/* Header & Controls */}
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Calendar</h1>
          <p className="mt-0.5 text-sm text-muted">
            View scheduled tasks by priority and jump straight into any day&apos;s journal.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-xl border border-line bg-surface p-1">
            <button
              type="button"
              onClick={() => navigate(-1)}
              aria-label={view === "month" ? "Previous month" : "Previous week"}
              className="grid size-8 place-items-center rounded-lg text-muted hover:bg-bg hover:text-fg"
            >
              <ChevronLeft className="size-4 rtl:-scale-x-100" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={jumpToToday}
              className="h-8 rounded-lg px-3 text-xs font-medium text-fg hover:bg-bg"
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => navigate(1)}
              aria-label={view === "month" ? "Next month" : "Next week"}
              className="grid size-8 place-items-center rounded-lg text-muted hover:bg-bg hover:text-fg"
            >
              <ChevronRight className="size-4 rtl:-scale-x-100" aria-hidden="true" />
            </button>
          </div>

          <div
            role="group"
            aria-label="Calendar view mode"
            className="inline-flex rounded-xl border border-line bg-surface p-1 text-xs font-medium"
          >
            <button
              type="button"
              onClick={() => setView("month")}
              aria-pressed={view === "month"}
              className={`h-8 rounded-lg px-3 ${
                view === "month" ? "bg-indigo-500/15 text-accent-fg" : "text-muted hover:text-fg"
              }`}
            >
              Month
            </button>
            <button
              type="button"
              onClick={() => {
                setView("week");
                setCursorDate(selectedDate);
              }}
              aria-pressed={view === "week"}
              className={`h-8 rounded-lg px-3 ${
                view === "week" ? "bg-indigo-500/15 text-accent-fg" : "text-muted hover:text-fg"
              }`}
            >
              Week
            </button>
          </div>
        </div>
      </header>

      {/* Main Split: Calendar Grid + Selected Day Panel */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        {/* Calendar Surface */}
        <section className="overflow-hidden rounded-2xl border border-line bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-semibold">{headerRangeLabel}</h2>
              {loadingRange && <Loader2 className="size-3.5 animate-spin text-muted" aria-hidden="true" />}
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted">
              <span className="inline-flex items-center gap-1">
                <span className="size-2 rounded-full bg-rose-500" aria-hidden="true" /> High
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="size-2 rounded-full bg-amber-500" aria-hidden="true" /> Medium
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="size-2 rounded-full bg-sky-500" aria-hidden="true" /> Low
              </span>
              <span className="inline-flex items-center gap-1">
                <BookOpen className="size-3 text-accent-fg" aria-hidden="true" /> Journal
              </span>
            </div>
          </div>

          {view === "month" ? (
            <div>
              {/* Weekday Header */}
              <div className="grid grid-cols-7 border-b border-line bg-bg/60 text-center text-xs font-medium text-muted">
                {WEEKDAYS.map((day) => (
                  <div key={day} className="py-2">
                    {day}
                  </div>
                ))}
              </div>

              {/* Month Grid */}
              <div className="grid grid-cols-7 divide-x divide-y divide-line">
                {monthCells.map((cell) => {
                  const dayTasks = tasksByDate.get(cell.iso) ?? [];
                  const journal = journalByDate.get(cell.iso);
                  const isToday = cell.iso === today;
                  const isSelected = cell.iso === selectedDate;

                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      onClick={() => setSelectedDate(cell.iso)}
                      aria-pressed={isSelected}
                      aria-label={`${formatFullDate(cell.iso)}, ${dayTasks.length} tasks${journal ? ", has journal entry" : ""}`}
                      className={`flex min-h-[96px] flex-col p-1.5 text-start transition-colors sm:min-h-[112px] sm:p-2 ${
                        !cell.inMonth ? "bg-bg/40 text-muted/60" : "bg-surface"
                      } ${
                        isSelected
                          ? "ring-2 ring-inset ring-accent bg-indigo-500/[0.06]"
                          : "hover:bg-bg/70"
                      }`}
                    >
                      <div className="mb-1 flex items-center justify-between gap-1">
                        <span
                          className={`grid size-6 place-items-center rounded-full text-xs font-medium ${
                            isToday ? "bg-accent text-white" : ""
                          }`}
                        >
                          {cell.dayNum}
                        </span>
                        {journal && (
                          <span
                            title="Journal entry recorded"
                            className="inline-flex items-center gap-0.5 rounded-full bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-medium text-accent-fg"
                          >
                            <BookOpen className="size-2.5" aria-hidden="true" />
                            {journal.mood && <span className="hidden sm:inline">{journal.mood.split(" ")[0]}</span>}
                          </span>
                        )}
                      </div>

                      <div className="w-full space-y-1">
                        {dayTasks.slice(0, 3).map((task) => {
                          const style = PRIORITY_STYLES[task.priority];
                          return (
                            <div
                              key={task.id}
                              dir="auto"
                              className={`truncate rounded border px-1.5 py-0.5 text-[11px] font-medium ${style.chip} ${
                                task.status === "done" ? "opacity-55 line-through" : ""
                              }`}
                            >
                              {task.title}
                            </div>
                          );
                        })}
                        {dayTasks.length > 3 && (
                          <span className="block px-1 text-[10px] font-medium text-muted">
                            +{dayTasks.length - 3} more
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            /* Weekly View */
            <div className="grid grid-cols-1 divide-y divide-line md:grid-cols-7 md:divide-x md:divide-y-0">
              {weekDays.map((day) => {
                const dayTasks = tasksByDate.get(day.iso) ?? [];
                const journal = journalByDate.get(day.iso);
                const isToday = day.iso === today;
                const isSelected = day.iso === selectedDate;

                return (
                  <div
                    key={day.iso}
                    className={`flex min-h-[260px] min-w-0 flex-col overflow-hidden p-2 transition-colors ${
                      isSelected ? "bg-indigo-500/[0.06]" : ""
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedDate(day.iso)}
                      aria-pressed={isSelected}
                      className={`mb-2.5 flex items-center justify-between gap-1 rounded-xl border px-2 py-2 text-start ${
                        isSelected
                          ? "border-accent bg-surface"
                          : "border-transparent bg-bg/60 hover:border-line"
                      }`}
                    >
                      <div className="min-w-0">
                        <span className="block text-[11px] font-medium text-muted">{day.weekday}</span>
                        <span
                          className={`mt-0.5 inline-flex items-center gap-1 text-xs font-semibold sm:text-sm ${
                            isToday ? "text-accent-fg" : "text-fg"
                          }`}
                        >
                          {day.monthShort} {day.dayNum}
                        </span>
                      </div>
                      {journal && (
                        <span
                          title="Journal entry recorded"
                          className="grid size-6 shrink-0 place-items-center rounded-full bg-indigo-500/15 text-accent-fg"
                        >
                          <BookOpen className="size-3.5" aria-hidden="true" />
                        </span>
                      )}
                    </button>

                    <div className="flex-1 space-y-2">
                      {dayTasks.length === 0 ? (
                        <p className="px-1 py-4 text-center text-[11px] text-muted/70">No tasks</p>
                      ) : (
                        dayTasks.map((task) => {
                          const style = PRIORITY_STYLES[task.priority];
                          const done = task.status === "done";
                          return (
                            <div
                              key={task.id}
                              className={`min-w-0 rounded-lg border border-line border-s-4 bg-surface p-2 text-xs ${style.border}`}
                            >
                              <div className="flex items-start gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void toggleTask(task)}
                                  aria-label={done ? `Mark "${task.title}" incomplete` : `Mark "${task.title}" complete`}
                                  className="mt-0.5 shrink-0 text-muted hover:text-accent-fg"
                                >
                                  {done ? (
                                    <CheckCircle2 className="size-3.5 text-emerald-500" aria-hidden="true" />
                                  ) : (
                                    <Circle className="size-3.5" aria-hidden="true" />
                                  )}
                                </button>
                                <span
                                  dir="auto"
                                  className={`min-w-0 flex-1 break-words leading-snug font-medium ${
                                    done ? "text-muted line-through" : "text-fg"
                                  }`}
                                >
                                  {task.title}
                                </span>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Selected Day Details Panel */}
        <aside className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5">
          <div className="border-b border-line pb-3">
            <div className="flex items-center gap-2 text-xs font-medium text-accent-fg">
              <CalendarIcon className="size-3.5" aria-hidden="true" />
              <span>{selectedDate === today ? "Today" : "Selected Day"}</span>
            </div>
            <h2 className="mt-1 text-base font-semibold">{formatFullDate(selectedDate)}</h2>
          </div>

          {/* Journal Card for Selected Date */}
          <div className="rounded-xl border border-line bg-bg/60 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <BookOpen className="size-4 text-accent-fg" aria-hidden="true" />
                <span>Daily Journal</span>
              </div>
              {selectedDayJournal?.mood && (
                <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] text-fg">
                  {selectedDayJournal.mood}
                </span>
              )}
            </div>

            {selectedDayJournal ? (
              <p dir="auto" className="mt-2 line-clamp-3 text-xs leading-relaxed text-muted">
                {selectedDayJournal.preview || "Mood logged for this day."}
              </p>
            ) : (
              <p className="mt-2 text-xs text-muted">No journal entry for this date yet.</p>
            )}

            <Link
              href={`/habits?tab=journal&date=${selectedDate}`}
              className="mt-3 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-medium text-accent-fg hover:border-accent"
            >
              <span>{selectedDayJournal ? "Open Journal Entry" : "Write Journal Entry"}</span>
              <ExternalLink className="size-3" aria-hidden="true" />
            </Link>
          </div>

          {/* Tasks Due on Selected Date */}
          <div className="flex-1 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">
                Tasks ({selectedDayTasks.length})
              </h3>
              <Link href="/tasks" className="text-xs text-muted hover:text-accent-fg">
                Manage all
              </Link>
            </div>

            {selectedDayTasks.length === 0 ? (
              <p className="rounded-xl border border-dashed border-line bg-bg/40 px-3 py-5 text-center text-xs text-muted">
                Nothing scheduled for {formatShortDate(selectedDate)}.
              </p>
            ) : (
              <ul className="space-y-2">
                {selectedDayTasks.map((task) => {
                  const done = task.status === "done";
                  const style = PRIORITY_STYLES[task.priority];
                  const project = task.projectId ? projectMap.get(task.projectId) : undefined;
                  return (
                    <li
                      key={task.id}
                      className="flex items-start gap-2.5 rounded-xl border border-line bg-bg/50 p-2.5"
                    >
                      <button
                        type="button"
                        onClick={() => void toggleTask(task)}
                        aria-label={done ? `Mark "${task.title}" incomplete` : `Mark "${task.title}" complete`}
                        aria-pressed={done}
                        className="mt-0.5 shrink-0 text-muted hover:text-accent-fg"
                      >
                        {done ? (
                          <CheckCircle2 className="size-4 text-emerald-500" aria-hidden="true" />
                        ) : (
                          <Circle className="size-4" aria-hidden="true" />
                        )}
                      </button>

                      <div className="min-w-0 flex-1">
                        <Link
                          href={`/tasks?id=${task.id}`}
                          dir="auto"
                          className={`block truncate text-sm font-medium hover:text-accent-fg ${
                            done ? "text-muted line-through" : "text-fg"
                          }`}
                        >
                          {task.title}
                        </Link>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className={`rounded border px-1.5 py-0.2 font-medium ${style.chip}`}>
                            {style.label}
                          </span>
                          {project && (
                            <span className="inline-flex items-center gap-1 text-muted">
                              <span
                                className="size-2 rounded-full"
                                style={{ backgroundColor: project.color }}
                                aria-hidden="true"
                              />
                              <span className="max-w-[110px] truncate" dir="auto">
                                {project.title}
                              </span>
                            </span>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Add Task for Selected Date */}
          <form onSubmit={handleAddTaskForDay} className="space-y-2.5 border-t border-line pt-3">
            <h3 className="text-xs font-semibold text-muted">Add task for {formatShortDate(selectedDate)}</h3>
            <div>
              <label htmlFor={addTitleId} className="sr-only">
                Task title
              </label>
              <input
                id={addTitleId}
                type="text"
                dir="auto"
                maxLength={300}
                value={newTaskTitle}
                onChange={(event) => setNewTaskTitle(event.target.value)}
                placeholder="Task title..."
                className="h-9 w-full rounded-lg border border-line bg-bg px-3 text-sm outline-none placeholder:text-muted focus:border-accent"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor={addPriorityId} className="sr-only">
                  Priority
                </label>
                <select
                  id={addPriorityId}
                  value={newTaskPriority}
                  onChange={(event) => setNewTaskPriority(event.target.value as CalendarTask["priority"])}
                  className="h-9 w-full rounded-lg border border-line bg-bg px-2 text-xs text-fg"
                >
                  <option value="high">High priority</option>
                  <option value="medium">Medium priority</option>
                  <option value="low">Low priority</option>
                </select>
              </div>
              <div>
                <label htmlFor={addProjectId} className="sr-only">
                  Project
                </label>
                <select
                  id={addProjectId}
                  value={newTaskProject}
                  onChange={(event) => setNewTaskProject(event.target.value)}
                  className="h-9 w-full rounded-lg border border-line bg-bg px-2 text-xs text-fg"
                >
                  <option value="">No project</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <button
              type="submit"
              disabled={adding || !newTaskTitle.trim()}
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>Add to {formatShortDate(selectedDate)}</span>
            </button>
          </form>
        </aside>
      </div>
    </div>
  );
}
