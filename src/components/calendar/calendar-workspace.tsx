"use client";

import {
  BookOpen,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  Plus,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { TaskCheck } from "@/components/check-mark";
import { useTranslation } from "react-i18next";
import { isDateRangeCovered, mergeDateRanges, type IsoDateRange } from "@/components/calendar/date-ranges";
import { EventList, useEventTime } from "@/components/calendar/event-list";
import { MOOD_KEY_MAP, type JournalEntryItem } from "@/components/habits/daily-journal";
import { extractJournalPreview } from "@/components/habits/journal-markdown";
import { useShell } from "@/components/shell/shell-context";
import { errorText } from "@/i18n/error-text";
import { useFormat } from "@/i18n/use-format";
import { apiFetch, fetchAll } from "@/lib/client-api";
import { addDays, reconcileCalendarDatesOnTodayChange, toLocalDate } from "@/lib/date";
import type { CalendarEventView } from "@/services/integrations/calendar-events";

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

/** Events and tasks a month cell shows before "+N more". */
const CELL_ITEMS = 3;

const PRIORITY_STYLES: Record<
  CalendarTask["priority"],
  { chip: string; dot: string; border: string }
> = {
  high: {
    chip: "border-rose-500/35 bg-rose-500/15 text-rose-800 dark:text-rose-200",
    dot: "bg-rose-500",
    border: "border-s-rose-500",
  },
  medium: {
    chip: "border-amber-500/35 bg-amber-500/15 text-amber-800 dark:text-amber-200",
    dot: "bg-amber-500",
    border: "border-s-amber-500",
  },
  low: {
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

function shiftMonth(iso: string, delta: number): string {
  const d = parseIsoDate(iso);
  return toLocalDate(new Date(d.getFullYear(), d.getMonth() + delta, 1));
}

export function CalendarWorkspace({
  today,
  initialRange,
  initialTasks,
  initialJournals,
  initialProjects,
  initialEvents,
}: {
  today: string;
  initialRange: { from: string; to: string };
  initialTasks: CalendarTask[];
  initialJournals: CalendarJournalSummary[];
  initialProjects: CalendarProject[];
  /** Null when no calendar is connected, and for guests. */
  initialEvents: CalendarEventView[] | null;
}) {
  const { t } = useTranslation(["calendar", "common", "habits", "tasks"]);
  const tRef = useRef(t);
  tRef.current = t;
  const fmt = useFormat();
  const { notify } = useShell();
  const addTitleId = useId();
  const addPriorityId = useId();
  const addProjectId = useId();

  const [tasks, setTasks] = useState<CalendarTask[]>(initialTasks);
  const [journals, setJournals] = useState<CalendarJournalSummary[]>(initialJournals);
  const [projects, setProjects] = useState<CalendarProject[]>(initialProjects);
  const [events, setEvents] = useState(initialEvents ?? []);
  const hasCalendar = initialEvents !== null;
  const eventTime = useEventTime();

  const [view, setView] = useState<CalendarViewMode>("month");
  const [{ cursorDate, selectedDate }, setCalendarDates] = useState(() => ({
    cursorDate: today,
    selectedDate: today,
  }));
  const setCursorDate = useCallback(
    (next: string | ((prev: string) => string)) =>
      setCalendarDates((prev) => ({
        ...prev,
        cursorDate: typeof next === "function" ? next(prev.cursorDate) : next,
      })),
    [],
  );
  const setSelectedDate = useCallback(
    (next: string | ((prev: string) => string)) =>
      setCalendarDates((prev) => ({
        ...prev,
        selectedDate: typeof next === "function" ? next(prev.selectedDate) : next,
      })),
    [],
  );
  const prevTodayRef = useRef(today);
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
    setEvents(initialEvents ?? []);
    loadedRangesRef.current = [initialRange];
    inFlightKeysRef.current.clear();
    if (initialMountRef.current) {
      initialMountRef.current = false;
      return;
    }
    // Bump refresh generation so router.refresh() refetches the currently viewed month outside initialRange
    refreshGenRef.current += 1;
    setRefreshGen(refreshGenRef.current);
  }, [initialTasks, initialJournals, initialEvents, initialRange]);
  useEffect(() => {
    const prevToday = prevTodayRef.current;
    if (prevToday === today) return;
    prevTodayRef.current = today;
    setCalendarDates((prev) =>
      reconcileCalendarDatesOnTodayChange(prev.cursorDate, prev.selectedDate, prevToday, today),
    );
  }, [today]);
  useEffect(() => setProjects(initialProjects), [initialProjects]);

  const weekdays = useMemo(
    // 2024-01-07 is a Sunday, matching the app's Sunday-first week.
    () => Array.from({ length: 7 }, (_, i) => fmt.date(new Date(2024, 0, 7 + i), { weekday: "short" })),
    [fmt],
  );

  const monthCells = useMemo(() => getMonthGridDates(cursorDate), [cursorDate]);
  const weekDays = useMemo(() => {
    const anchor = parseIsoDate(cursorDate);
    const startOfWeek = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - anchor.getDay());
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(startOfWeek.getFullYear(), startOfWeek.getMonth(), startOfWeek.getDate() + i);
      const iso = toLocalDate(d);
      return {
        iso,
        weekday: weekdays[i],
        dayLabel: fmt.shortDate(iso),
      };
    });
  }, [cursorDate, weekdays, fmt]);

  const formatMonthTitle = useCallback(
    (iso: string) => fmt.date(parseIsoDate(iso), { month: "long", year: "numeric" }),
    [fmt],
  );

  const formatFullDate = useCallback(
    (iso: string) =>
      fmt.date(parseIsoDate(iso), {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric",
      }),
    [fmt],
  );

  function formatMood(value: string): string {
    if (value in MOOD_KEY_MAP) {
      return t(`habits:${MOOD_KEY_MAP[value as keyof typeof MOOD_KEY_MAP]}`);
    }
    return value;
  }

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
        const [fetchedTasks, fetchedJournals, fetchedEvents] = await Promise.all([
          fetchAll<CalendarTask>("/api/tasks", { dueFrom: from, dueTo: to }),
          apiFetch<JournalEntryItem[]>(`/api/journal?${new URLSearchParams({ from, to })}`),
          hasCalendar
            ? apiFetch<CalendarEventView[]>(`/api/integrations/events?${new URLSearchParams({ from, to })}`)
            : [],
        ]);
        // Only ignore results from before a full router.refresh(); keep all in-session navigations
        if (generation !== refreshGenRef.current) return;

        setTasks((prev) => {
          const byId = new Map(prev.map((task) => [task.id, task]));
          for (const task of fetchedTasks) {
            byId.set(task.id, {
              id: task.id,
              title: task.title,
              status: task.status,
              priority: task.priority,
              dueDate: task.dueDate,
              projectId: task.projectId,
              order: task.order,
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

        setEvents((prev) => {
          const byId = new Map(prev.map((event) => [event.id, event]));
          for (const event of fetchedEvents) {
            // A long event is returned with the days of one range at a time.
            const dates = new Set([...(byId.get(event.id)?.dates ?? []), ...event.dates]);
            byId.set(event.id, { ...event, dates: [...dates] });
          }
          return [...byId.values()];
        });

        // Merge only overlapping/adjacent ranges so skipped months stay unfetched and will load when visited
        loadedRangesRef.current = mergeDateRanges(loadedRangesRef.current, target);
      } catch {
        if (generation === refreshGenRef.current) {
          notify(tRef.current("notices.loadRangeError"));
        }
      } finally {
        inFlightKeysRef.current.delete(key);
        inFlightCountRef.current = Math.max(0, inFlightCountRef.current - 1);
        if (inFlightCountRef.current === 0) setLoadingRange(false);
      }
    },
    [notify, hasCalendar],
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

  const eventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEventView[]>();
    for (const event of events) {
      for (const date of event.dates) {
        const list = map.get(date) ?? [];
        list.push(event);
        map.set(date, list);
      }
    }
    for (const list of map.values()) {
      list.sort(
        (a, b) =>
          Number(b.isAllDay) - Number(a.isAllDay) || a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id),
      );
    }
    return map;
  }, [events]);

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
    const endWithYear = fmt.date(parseIsoDate(end.iso), { month: "short", day: "numeric", year: "numeric" });
    return `${fmt.shortDate(start.iso)} – ${endWithYear}`;
  }, [view, cursorDate, weekDays, formatMonthTitle, fmt]);

  const selectedDayTasks = useMemo(() => tasksByDate.get(selectedDate) ?? [], [tasksByDate, selectedDate]);
  const selectedDayEvents = useMemo(() => eventsByDate.get(selectedDate) ?? [], [eventsByDate, selectedDate]);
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
    setTasks((prev) => prev.map((item) => (item.id === task.id ? { ...item, status: nextStatus } : item)));
    try {
      const updated = await apiFetch<CalendarTask & { nextOccurrence?: CalendarTask }>(`/api/tasks/${task.id}`, {
        method: "PATCH",
        body: { status: nextStatus },
      });
      setTasks((prev) => {
        const mapped = prev.map((item) =>
          item.id === task.id
            ? {
                id: updated.id,
                title: updated.title,
                status: updated.status,
                priority: updated.priority,
                dueDate: updated.dueDate,
                projectId: updated.projectId,
                order: updated.order,
              }
            : item,
        );
        if (updated.nextOccurrence && !mapped.some((item) => item.id === updated.nextOccurrence!.id)) {
          const next = updated.nextOccurrence;
          return [
            ...mapped,
            {
              id: next.id,
              title: next.title,
              status: next.status,
              priority: next.priority,
              dueDate: next.dueDate,
              projectId: next.projectId,
              order: next.order,
            },
          ];
        }
        return mapped;
      });
      if (updated.nextOccurrence?.dueDate) {
        notify(t("tasks:notices.recurringCompleted", { date: fmt.shortDate(updated.nextOccurrence.dueDate) }));
      }
    } catch {
      // Targeted single-item rollback
      setTasks((prev) => prev.map((item) => (item.id === task.id ? { ...item, status: previousStatus } : item)));
      notify(t("notices.updateTaskError"));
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
      notify(t("notices.taskScheduled", { date: fmt.shortDate(selectedDate) }));
    } catch (cause) {
      notify(errorText(t, cause, t("notices.addTaskError")));
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      {/* Header & Controls */}
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-3xl leading-tight font-bold sm:text-4xl sm:leading-tight rtl:leading-normal">{t("title")}</h1>
          <p className="mt-0.5 text-sm text-muted">{t("subtitle")}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-xl border border-line bg-surface p-1">
            <button
              type="button"
              onClick={() => navigate(-1)}
              aria-label={view === "month" ? t("previousMonth") : t("previousWeek")}
              className="grid size-8 place-items-center rounded-lg text-muted hover:bg-bg hover:text-fg"
            >
              <ChevronLeft className="size-4 rtl:-scale-x-100" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={jumpToToday}
              className="h-8 rounded-lg px-3 text-xs font-medium text-fg hover:bg-bg"
            >
              {t("common:labels.today")}
            </button>
            <button
              type="button"
              onClick={() => navigate(1)}
              aria-label={view === "month" ? t("nextMonth") : t("nextWeek")}
              className="grid size-8 place-items-center rounded-lg text-muted hover:bg-bg hover:text-fg"
            >
              <ChevronRight className="size-4 rtl:-scale-x-100" aria-hidden="true" />
            </button>
          </div>

          <div
            role="group"
            aria-label={t("viewModeAria")}
            className="inline-flex rounded-xl border border-line bg-surface p-1 text-xs font-medium"
          >
            <button
              type="button"
              onClick={() => setView("month")}
              aria-pressed={view === "month"}
              className={`h-8 rounded-lg px-3 ${
                view === "month" ? "bg-accent/15 text-accent-fg" : "text-muted hover:text-fg"
              }`}
            >
              {t("monthView")}
            </button>
            <button
              type="button"
              onClick={() => {
                setView("week");
                setCursorDate(selectedDate);
              }}
              aria-pressed={view === "week"}
              className={`h-8 rounded-lg px-3 ${
                view === "week" ? "bg-accent/15 text-accent-fg" : "text-muted hover:text-fg"
              }`}
            >
              {t("weekView")}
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
                <span className="size-2 rounded-full bg-rose-500" aria-hidden="true" /> {t("common:priority.high")}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="size-2 rounded-full bg-amber-500" aria-hidden="true" /> {t("common:priority.medium")}
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="size-2 rounded-full bg-sky-500" aria-hidden="true" /> {t("common:priority.low")}
              </span>
              <span className="inline-flex items-center gap-1">
                <BookOpen className="size-3 text-accent-fg" aria-hidden="true" /> {t("legendJournal")}
              </span>
            </div>
          </div>

          {view === "month" ? (
            <div>
              {/* Weekday Header */}
              <div className="grid grid-cols-7 border-b border-line bg-bg/60 text-center text-xs font-medium text-muted">
                {weekdays.map((day, idx) => (
                  <div key={idx} className="py-2">
                    {day}
                  </div>
                ))}
              </div>

              {/* Month Grid */}
              <div className="grid grid-cols-7 divide-x divide-y divide-line">
                {monthCells.map((cell) => {
                  const dayTasks = tasksByDate.get(cell.iso) ?? [];
                  const dayEvents = eventsByDate.get(cell.iso) ?? [];
                  const shownEvents = dayEvents.slice(0, CELL_ITEMS);
                  const shownTasks = dayTasks.slice(0, CELL_ITEMS - shownEvents.length);
                  const hidden = dayEvents.length + dayTasks.length - shownEvents.length - shownTasks.length;
                  const journal = journalByDate.get(cell.iso);
                  const isToday = cell.iso === today;
                  const isSelected = cell.iso === selectedDate;

                  return (
                    <button
                      key={cell.iso}
                      type="button"
                      onClick={() => setSelectedDate(cell.iso)}
                      aria-pressed={isSelected}
                      aria-label={[
                        journal
                          ? t("dayCellAriaWithJournal", { date: formatFullDate(cell.iso), count: dayTasks.length })
                          : t("dayCellAria", { date: formatFullDate(cell.iso), count: dayTasks.length }),
                        ...(dayEvents.length ? [t("events.count", { count: dayEvents.length })] : []),
                      ].join(t("events.separator"))}
                      className={`flex min-h-[96px] flex-col p-1.5 text-start transition-colors sm:min-h-[112px] sm:p-2 ${
                        !cell.inMonth ? "bg-bg/40 text-muted/60" : "bg-surface"
                      } ${
                        isSelected
                          ? "ring-2 ring-inset ring-accent bg-accent/[0.06]"
                          : "hover:bg-bg/70"
                      }`}
                    >
                      <div className="mb-1 flex items-center justify-between gap-1">
                        <span
                          className={`grid size-6 place-items-center rounded-full text-xs font-medium ${
                            isToday ? "bg-accent text-on-accent" : ""
                          }`}
                        >
                          {cell.dayNum}
                        </span>
                        {journal && (
                          <span
                            title={t("journalRecordedTitle")}
                            className="inline-flex items-center gap-0.5 rounded-full bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent-fg"
                          >
                            <BookOpen className="size-2.5" aria-hidden="true" />
                            {journal.mood && <span className="hidden sm:inline">{journal.mood.split(" ")[0]}</span>}
                          </span>
                        )}
                      </div>

                      <div className="w-full space-y-1">
                        {shownEvents.map((event) => (
                          <div
                            key={event.id}
                            dir="auto"
                            className="truncate rounded border border-accent/35 bg-accent/10 px-1.5 py-0.5 text-[11px] font-medium text-accent-fg"
                          >
                            {event.title || t("events.untitled")}
                          </div>
                        ))}
                        {shownTasks.map((task) => {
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
                        {hidden > 0 && (
                          <span className="block px-1 text-[10px] font-medium text-muted">
                            <bdi>
                              {dayEvents.length > 0
                                ? t("events.moreItems", { count: hidden })
                                : t("moreTasks", { count: hidden })}
                            </bdi>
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
                const dayEvents = eventsByDate.get(day.iso) ?? [];
                const journal = journalByDate.get(day.iso);
                const isToday = day.iso === today;
                const isSelected = day.iso === selectedDate;

                return (
                  <div
                    key={day.iso}
                    className={`flex min-h-[260px] min-w-0 flex-col overflow-hidden p-2 transition-colors ${
                      isSelected ? "bg-accent/[0.06]" : ""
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
                          {day.dayLabel}
                        </span>
                      </div>
                      {journal && (
                        <span
                          title={t("journalRecordedTitle")}
                          className="grid size-6 shrink-0 place-items-center rounded-full bg-accent/15 text-accent-fg"
                        >
                          <BookOpen className="size-3.5" aria-hidden="true" />
                        </span>
                      )}
                    </button>

                    <div className="flex-1 space-y-2">
                      {dayEvents.map((event) => (
                        <div key={event.id} className="min-w-0 rounded-lg border border-accent/35 bg-accent/10 p-2 text-xs">
                          <p className="leading-snug font-medium break-words text-fg" dir="auto">
                            {event.title || t("events.untitled")}
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted">
                            <bdi>{eventTime(event)}</bdi>
                          </p>
                        </div>
                      ))}
                      {dayTasks.length === 0 ? (
                        <p className="px-1 py-4 text-center text-[11px] text-muted/70">{t("noTasks")}</p>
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
                                  aria-label={
                                    done
                                      ? t("markIncomplete", { title: task.title })
                                      : t("markComplete", { title: task.title })
                                  }
                                  className="mt-0.5 shrink-0 text-muted hover:text-accent-fg"
                                >
                                  <TaskCheck done={done} className="size-3.5" />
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
              <span>{selectedDate === today ? t("common:labels.today") : t("selectedDay")}</span>
            </div>
            <h2 className="mt-1 text-base font-semibold">{formatFullDate(selectedDate)}</h2>
          </div>

          {/* Journal Card for Selected Date */}
          <div className="rounded-xl border border-line bg-bg/60 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold">
                <BookOpen className="size-4 text-accent-fg" aria-hidden="true" />
                <span>{t("dailyJournal")}</span>
              </div>
              {selectedDayJournal?.mood && (
                <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] text-fg">
                  {formatMood(selectedDayJournal.mood)}
                </span>
              )}
            </div>

            {selectedDayJournal ? (
              <p dir="auto" className="mt-2 line-clamp-3 text-xs leading-relaxed text-muted">
                {selectedDayJournal.preview || t("moodLoggedOnly")}
              </p>
            ) : (
              <p className="mt-2 text-xs text-muted">{t("noJournalForDate")}</p>
            )}

            <Link
              href={`/habits?tab=journal&date=${selectedDate}`}
              className="mt-3 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-medium text-accent-fg hover:border-accent"
            >
              <span>{selectedDayJournal ? t("openJournalEntry") : t("writeJournalEntry")}</span>
              <ExternalLink className="size-3" aria-hidden="true" />
            </Link>
          </div>

          {/* Meetings on Selected Date */}
          {selectedDayEvents.length > 0 && (
            <div className="space-y-1">
              <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">
                {t("events.heading", { count: selectedDayEvents.length })}
              </h3>
              <EventList events={selectedDayEvents} />
            </div>
          )}

          {/* Tasks Due on Selected Date */}
          <div className="flex-1 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">
                {t("tasksHeading", { count: selectedDayTasks.length })}
              </h3>
              <Link href="/tasks" className="text-xs text-muted hover:text-accent-fg">
                {t("manageAll")}
              </Link>
            </div>

            {selectedDayTasks.length === 0 ? (
              <p className="rounded-xl border border-dashed border-line bg-bg/40 px-3 py-5 text-center text-xs text-muted">
                {t("nothingScheduled", { date: fmt.shortDate(selectedDate) })}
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
                        aria-label={
                          done ? t("markIncomplete", { title: task.title }) : t("markComplete", { title: task.title })
                        }
                        aria-pressed={done}
                        className="mt-0.5 shrink-0 text-muted hover:text-accent-fg"
                      >
                        <TaskCheck done={done} className="size-4" />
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
                            {t(`common:priority.${task.priority}`)}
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
            <h3 className="text-xs font-semibold text-muted">
              {t("addTaskForDate", { date: fmt.shortDate(selectedDate) })}
            </h3>
            <div>
              <label htmlFor={addTitleId} className="sr-only">
                {t("taskTitleLabel")}
              </label>
              <input
                id={addTitleId}
                type="text"
                dir="auto"
                maxLength={300}
                value={newTaskTitle}
                onChange={(event) => setNewTaskTitle(event.target.value)}
                placeholder={t("taskTitlePlaceholder")}
                className="h-9 w-full rounded-lg border border-line bg-bg px-3 text-sm outline-none placeholder:text-muted focus:border-accent"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor={addPriorityId} className="sr-only">
                  {t("common:labels.priority")}
                </label>
                <select
                  id={addPriorityId}
                  value={newTaskPriority}
                  onChange={(event) => setNewTaskPriority(event.target.value as CalendarTask["priority"])}
                  className="h-9 w-full rounded-lg border border-line bg-bg px-2 text-xs text-fg"
                >
                  <option value="high">{t("highPriority")}</option>
                  <option value="medium">{t("mediumPriority")}</option>
                  <option value="low">{t("lowPriority")}</option>
                </select>
              </div>
              <div>
                <label htmlFor={addProjectId} className="sr-only">
                  {t("projectLabel")}
                </label>
                <select
                  id={addProjectId}
                  value={newTaskProject}
                  onChange={(event) => setNewTaskProject(event.target.value)}
                  className="h-9 w-full rounded-lg border border-line bg-bg px-2 text-xs text-fg"
                >
                  <option value="">{t("noProject")}</option>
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
              className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-accent px-3 text-xs font-medium text-on-accent hover:bg-accent-hover disabled:opacity-50"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              <span>{t("addToDate", { date: fmt.shortDate(selectedDate) })}</span>
            </button>
          </form>
        </aside>
      </div>
    </div>
  );
}
