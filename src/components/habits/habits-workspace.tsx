"use client";

import {
  Award,
  BookOpen,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Flame,
  Pencil,
  Plus,
  Repeat,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useShell } from "@/components/shell/shell-context";
import { useFormat } from "@/i18n/use-format";
import { apiFetch } from "@/lib/client-api";
import { addDays, reconcileDateOnTodayChange, toLocalDate } from "@/lib/date";
import { DailyJournal, type JournalEntryItem, type JournalSummaryItem } from "./daily-journal";
import { HabitModal, type HabitItem } from "./habit-modal";
import { extractJournalPreview } from "./journal-markdown";
import { computeAllHabitStreaks, type HabitLogLike } from "./streak";

type ActiveTab = "habits" | "journal";
type GridPeriod = "week" | "month";

function parseIso(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function shiftMonth(iso: string, delta: number): string {
  const d = parseIso(iso);
  return toLocalDate(new Date(d.getFullYear(), d.getMonth() + delta, 1));
}

export function HabitsWorkspace({
  today,
  initialTab,
  initialJournalDate,
  initialHabits,
  initialLogs,
  initialActiveJournal,
  initialRecentJournals,
}: {
  today: string;
  initialTab: ActiveTab;
  initialJournalDate: string;
  initialHabits: HabitItem[];
  initialLogs: HabitLogLike[];
  initialActiveJournal: JournalEntryItem | null;
  initialRecentJournals: JournalSummaryItem[];
}) {
  const { t } = useTranslation(["habits", "common"]);
  const fmt = useFormat();
  const searchParams = useSearchParams();
  const { notify } = useShell();

  const [tab, setTab] = useState<ActiveTab>(initialTab);
  const [habits, setHabits] = useState<HabitItem[]>(initialHabits);
  const [logs, setLogs] = useState<HabitLogLike[]>(initialLogs);
  const [recentJournals, setRecentJournals] = useState<JournalSummaryItem[]>(initialRecentJournals);

  // Persistent journal entry cache across tab switches so saved edits are never replaced by stale SSR props
  const journalCacheRef = useRef<Map<string, JournalEntryItem | null>>(
    new Map([[initialJournalDate, initialActiveJournal]]),
  );

  const [period, setPeriod] = useState<GridPeriod>("week");
  const [cursorDate, setCursorDate] = useState(today);
  const prevTodayRef = useRef(today);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingHabit, setEditingHabit] = useState<HabitItem | null>(null);

  useEffect(() => {
    const prevToday = prevTodayRef.current;
    if (prevToday === today) return;
    prevTodayRef.current = today;
    setCursorDate((prev) => reconcileDateOnTodayChange(prev, prevToday, today));
  }, [today]);
  useEffect(() => setHabits(initialHabits), [initialHabits]);
  useEffect(() => setLogs(initialLogs), [initialLogs]);
  useEffect(() => setRecentJournals(initialRecentJournals), [initialRecentJournals]);
  const urlTab: ActiveTab = searchParams.get("tab") === "journal" ? "journal" : "habits";
  useEffect(() => setTab(urlTab), [urlTab]);
  useEffect(() => {
    if (!journalCacheRef.current.has(initialJournalDate)) {
      journalCacheRef.current.set(initialJournalDate, initialActiveJournal);
    }
  }, [initialJournalDate, initialActiveJournal]);

  const completedSet = useMemo(() => {
    const set = new Set<string>();
    for (const log of logs) {
      if (log.completed) set.add(`${log.habitId}:${log.date}`);
    }
    return set;
  }, [logs]);

  const streakByHabit = useMemo(
    () => computeAllHabitStreaks(logs, habits.map((h) => h.id), today),
    [habits, logs, today],
  );

  const weekDays = useMemo(() => {
    const anchor = parseIso(cursorDate);
    const start = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - anchor.getDay());
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      return { iso: toLocalDate(d), dayShort: fmt.date(d, { weekday: "short" }), dayNum: d.getDate() };
    });
  }, [cursorDate, fmt]);

  const monthDays = useMemo(() => {
    const anchor = parseIso(cursorDate);
    const year = anchor.getFullYear();
    const month = anchor.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    return Array.from({ length: daysInMonth }, (_, i) => {
      const d = new Date(year, month, i + 1);
      return { iso: toLocalDate(d), dayNum: i + 1, weekdayInitial: fmt.date(d, { weekday: "narrow" }) };
    });
  }, [cursorDate, fmt]);

  const rangeLabel = useMemo(() => {
    if (period === "month") {
      return fmt.date(parseIso(cursorDate), { month: "long", year: "numeric" });
    }
    return `${fmt.shortDate(weekDays[0].iso)} – ${fmt.shortDate(weekDays[6].iso)}`;
  }, [period, cursorDate, weekDays, fmt]);

  const summary = useMemo(() => {
    let doneToday = 0;
    let bestCurrent = 0;
    let bestEver = 0;
    for (const habit of habits) {
      const s = streakByHabit.get(habit.id);
      if (!s) continue;
      if (s.completedToday) doneToday += 1;
      if (s.current > bestCurrent) bestCurrent = s.current;
      if (s.best > bestEver) bestEver = s.best;
    }
    return { doneToday, bestCurrent, bestEver };
  }, [habits, streakByHabit]);

  async function toggleLog(habitId: string, date: string) {
    // Disallow checking off future dates
    if (date > today) return;

    const existing = logs.find((l) => l.habitId === habitId && l.date === date);
    const hadEntry = Boolean(existing);
    const prevCompleted = existing?.completed ?? false;
    const nextCompleted = !prevCompleted;

    setLogs((prev) => {
      const idx = prev.findIndex((l) => l.habitId === habitId && l.date === date);
      if (idx >= 0) {
        return prev.map((l, i) => (i === idx ? { ...l, completed: nextCompleted } : l));
      }
      return [...prev, { habitId, date, completed: nextCompleted }];
    });

    try {
      await apiFetch("/api/habits/logs", {
        method: "PUT",
        body: { habitId, date, completed: nextCompleted },
      });
    } catch {
      // Targeted single-item rollback so concurrent toggles on other habits/dates stay intact
      setLogs((prev) => {
        if (!hadEntry) {
          return prev.filter((l) => !(l.habitId === habitId && l.date === date));
        }
        return prev.map((l) =>
          l.habitId === habitId && l.date === date ? { ...l, completed: prevCompleted } : l,
        );
      });
      notify(t("notices.saveLogError"));
    }
  }

  async function handleSaveHabit(
    input: { title: string; icon: string | null; color: string },
    existingId?: string,
  ) {
    if (existingId) {
      const updated = await apiFetch<HabitItem>(`/api/habits/${existingId}`, {
        method: "PATCH",
        body: input,
      });
      setHabits((prev) => prev.map((h) => (h.id === existingId ? updated : h)));
      notify(t("notices.updated"));
    } else {
      const created = await apiFetch<HabitItem>("/api/habits", {
        method: "POST",
        body: input,
      });
      setHabits((prev) => [...prev, created]);
      notify(t("notices.created"));
    }
  }

  async function handleDeleteHabit(id: string) {
    await apiFetch<void>(`/api/habits/${id}`, { method: "DELETE" });
    setHabits((prev) => prev.filter((h) => h.id !== id));
    setLogs((prev) => prev.filter((l) => l.habitId !== id));
    notify(t("notices.deleted"));
  }

  const handleEntrySaved = useCallback((saved: JournalEntryItem) => {
    journalCacheRef.current.set(saved.date, saved);
    const summaryItem: JournalSummaryItem = {
      id: saved.id,
      date: saved.date,
      preview: extractJournalPreview(saved.content),
      mood: saved.mood,
      updatedAt: saved.updatedAt,
    };
    setRecentJournals((prev) => {
      const idx = prev.findIndex((e) => e.date === saved.date);
      if (idx >= 0) return prev.map((e, i) => (i === idx ? summaryItem : e));
      return [summaryItem, ...prev];
    });
  }, []);

  function navigatePeriod(delta: -1 | 1) {
    if (period === "week") {
      setCursorDate((prev) => addDays(prev, delta * 7));
    } else {
      setCursorDate((prev) => shiftMonth(prev, delta));
    }
  }

  function switchTab(next: ActiveTab) {
    setTab(next);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (next === "journal") {
        url.searchParams.set("tab", "journal");
      } else {
        url.searchParams.delete("tab");
        url.searchParams.delete("date");
      }
      window.history.replaceState(null, "", url.toString());
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {/* Header & Section Tabs */}
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
          <p className="mt-0.5 text-sm text-muted">{t("subtitle")}</p>
        </div>

        <div
          role="tablist"
          aria-label={t("tabsAria")}
          className="inline-flex self-start rounded-xl border border-line bg-surface p-1 text-sm font-medium"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "habits"}
            onClick={() => switchTab("habits")}
            className={`inline-flex h-9 items-center gap-2 rounded-lg px-3.5 ${
              tab === "habits" ? "bg-indigo-500/15 text-accent-fg" : "text-muted hover:text-fg"
            }`}
          >
            <Repeat className="size-4" aria-hidden="true" />
            <span>{t("habitTrackerTab")}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "journal"}
            onClick={() => switchTab("journal")}
            className={`inline-flex h-9 items-center gap-2 rounded-lg px-3.5 ${
              tab === "journal" ? "bg-indigo-500/15 text-accent-fg" : "text-muted hover:text-fg"
            }`}
          >
            <BookOpen className="size-4" aria-hidden="true" />
            <span>{t("dailyJournalTab")}</span>
          </button>
        </div>
      </header>

      <div role="tabpanel" hidden={tab !== "journal"}>
        <DailyJournal
          today={today}
          initialDate={initialJournalDate}
          isActive={tab === "journal"}
          journalCacheRef={journalCacheRef}
          recentEntries={recentJournals}
          serverEntry={initialActiveJournal}
          onEntrySaved={handleEntrySaved}
        />
      </div>

      <div role="tabpanel" hidden={tab !== "habits"} className="space-y-5">
        {/* Stats Strip */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-line bg-surface p-4">
            <div className="flex items-center gap-2 text-xs font-medium text-muted">
              <Check className="size-4 text-emerald-500" aria-hidden="true" />
              <span>{t("stats.completedToday")}</span>
            </div>
            <p className="mt-1.5 text-2xl font-semibold">
              <bdi>
                {summary.doneToday} <span className="text-sm font-normal text-muted">/ {habits.length}</span>
              </bdi>
            </p>
          </div>
          <div className="rounded-2xl border border-line bg-surface p-4">
            <div className="flex items-center gap-2 text-xs font-medium text-muted">
              <Flame className="size-4 text-amber-500" aria-hidden="true" />
              <span>{t("stats.topCurrentStreak")}</span>
            </div>
            <p className="mt-1.5 text-2xl font-semibold">
              <bdi>{t("streakDays", { count: summary.bestCurrent })}</bdi>
            </p>
          </div>
          <div className="rounded-2xl border border-line bg-surface p-4">
            <div className="flex items-center gap-2 text-xs font-medium text-muted">
              <Award className="size-4 text-accent-fg" aria-hidden="true" />
              <span>{t("stats.allTimeBestStreak")}</span>
            </div>
            <p className="mt-1.5 text-2xl font-semibold">
              <bdi>{t("streakDays", { count: summary.bestEver })}</bdi>
            </p>
          </div>
        </div>

        {/* Grid Controls */}
        <section className="overflow-hidden rounded-2xl border border-line bg-surface">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center rounded-xl border border-line bg-bg p-0.5">
                <button
                  type="button"
                  onClick={() => navigatePeriod(-1)}
                  aria-label={period === "week" ? t("grid.previousWeek") : t("grid.previousMonth")}
                  className="grid size-8 place-items-center rounded-lg text-muted hover:bg-surface hover:text-fg"
                >
                  <ChevronLeft className="size-4 rtl:-scale-x-100" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setCursorDate(today)}
                  className="h-8 rounded-lg px-2.5 text-xs font-medium hover:bg-surface"
                >
                  {t("common:labels.today")}
                </button>
                <button
                  type="button"
                  onClick={() => navigatePeriod(1)}
                  aria-label={period === "week" ? t("grid.nextWeek") : t("grid.nextMonth")}
                  className="grid size-8 place-items-center rounded-lg text-muted hover:bg-surface hover:text-fg"
                >
                  <ChevronRight className="size-4 rtl:-scale-x-100" aria-hidden="true" />
                </button>
              </div>

              <h2 className="flex items-center gap-1.5 text-sm font-semibold">
                <Calendar className="size-4 text-muted" aria-hidden="true" />
                <span>{rangeLabel}</span>
              </h2>
            </div>

            <div className="flex items-center gap-2">
              <div
                role="group"
                aria-label={t("grid.periodAria")}
                className="inline-flex rounded-xl border border-line bg-bg p-0.5 text-xs font-medium"
              >
                <button
                  type="button"
                  onClick={() => setPeriod("week")}
                  aria-pressed={period === "week"}
                  className={`h-8 rounded-lg px-3 ${
                    period === "week" ? "bg-surface text-accent-fg shadow-xs" : "text-muted hover:text-fg"
                  }`}
                >
                  {t("grid.weekly")}
                </button>
                <button
                  type="button"
                  onClick={() => setPeriod("month")}
                  aria-pressed={period === "month"}
                  className={`h-8 rounded-lg px-3 ${
                    period === "month" ? "bg-surface text-accent-fg shadow-xs" : "text-muted hover:text-fg"
                  }`}
                >
                  {t("grid.monthly")}
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setEditingHabit(null);
                  setModalOpen(true);
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-xs font-medium text-white hover:bg-accent-hover"
              >
                <Plus className="size-4" aria-hidden="true" />
                <span>{t("grid.newHabit")}</span>
              </button>
            </div>
          </div>

          {habits.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm text-muted">{t("grid.empty")}</p>
              <button
                type="button"
                onClick={() => {
                  setEditingHabit(null);
                  setModalOpen(true);
                }}
                className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-xs font-medium text-white hover:bg-accent-hover"
              >
                <Plus className="size-4" aria-hidden="true" />
                <span>{t("grid.createFirst")}</span>
              </button>
            </div>
          ) : period === "week" ? (
            /* Weekly Check-Off Grid */
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <caption className="sr-only">{t("grid.weeklyCaption", { range: rangeLabel })}</caption>
                <thead>
                  <tr className="border-b border-line bg-bg/50 text-xs text-muted">
                    <th scope="col" className="px-3 py-3 text-start font-medium">
                      {t("grid.habitCol")}
                    </th>
                    {weekDays.map((day) => {
                      const isToday = day.iso === today;
                      return (
                        <th key={day.iso} scope="col" className="px-1 py-2.5 text-center font-medium">
                          <span className="block text-[11px]">{day.dayShort}</span>
                          <span
                            className={`mt-0.5 inline-grid size-6 place-items-center rounded-full text-xs ${
                              isToday ? "bg-accent font-semibold text-white" : "text-fg"
                            }`}
                          >
                            {day.dayNum}
                          </span>
                        </th>
                      );
                    })}
                    <th scope="col" className="px-2 py-3 text-center font-medium">
                      {t("grid.streakCol")}
                    </th>
                    <th scope="col" className="px-2 py-3 text-center font-medium">
                      {t("grid.bestCol")}
                    </th>
                    <th scope="col" className="w-10 px-2 py-3 text-end font-medium">
                      <span className="sr-only">{t("grid.actionsCol")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {habits.map((habit) => {
                    const stats = streakByHabit.get(habit.id) ?? {
                      current: 0,
                      best: 0,
                      totalCompleted: 0,
                      completedToday: false,
                    };
                    return (
                      <tr key={habit.id} className="hover:bg-bg/40">
                        <th scope="row" className="max-w-[180px] px-3 py-3 text-start font-medium">
                          <div className="flex items-center gap-2">
                            <span
                              className="size-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: habit.color }}
                              aria-hidden="true"
                            />
                            {habit.icon && (
                              <span className="text-base leading-none" aria-hidden="true">
                                {habit.icon}
                              </span>
                            )}
                            <span className="truncate" dir="auto">
                              {habit.title}
                            </span>
                          </div>
                        </th>

                        {weekDays.map((day) => {
                          const isFuture = day.iso > today;
                          const done = !isFuture && completedSet.has(`${habit.id}:${day.iso}`);
                          const isToday = day.iso === today;
                          return (
                            <td
                              key={day.iso}
                              className={`px-1 py-2 text-center ${isToday ? "bg-indigo-500/[0.05]" : ""}`}
                            >
                              <button
                                type="button"
                                disabled={isFuture}
                                onClick={() => void toggleLog(habit.id, day.iso)}
                                aria-pressed={done}
                                aria-label={
                                  isFuture
                                    ? t("grid.cellFutureAria", { title: habit.title, date: day.iso })
                                    : done
                                      ? t("grid.cellCompletedAria", { title: habit.title, date: day.iso })
                                      : t("grid.cellNotCompletedAria", { title: habit.title, date: day.iso })
                                }
                                className={`mx-auto grid size-8 place-items-center rounded-lg border transition-all sm:size-9 sm:rounded-xl ${
                                  isFuture ? "cursor-not-allowed opacity-35" : "hover:scale-105"
                                }`}
                                style={
                                  done
                                    ? { backgroundColor: habit.color, borderColor: habit.color, color: "#ffffff" }
                                    : { borderColor: "var(--line)", backgroundColor: "var(--bg)" }
                                }
                              >
                                {done && <Check className="size-4 stroke-[3]" aria-hidden="true" />}
                              </button>
                            </td>
                          );
                        })}

                        <td className="px-2 py-3 text-center">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${
                              stats.current > 0
                                ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                                : "bg-bg text-muted"
                            }`}
                          >
                            <span aria-hidden="true">🔥</span>
                            <bdi>{t("streakDays", { count: stats.current })}</bdi>
                          </span>
                        </td>

                        <td className="px-2 py-3 text-center text-xs font-medium text-muted">
                          <bdi>{t("streakDays", { count: stats.best })}</bdi>
                        </td>

                        <td className="px-2 py-3 text-end">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingHabit(habit);
                              setModalOpen(true);
                            }}
                            aria-label={t("grid.editHabitAria", { title: habit.title })}
                            className="grid size-8 place-items-center rounded-lg text-muted hover:bg-bg hover:text-fg"
                          >
                            <Pencil className="size-3.5" aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            /* Monthly Check-Off Matrix */
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <caption className="sr-only">{t("grid.monthlyCaption", { range: rangeLabel })}</caption>
                <thead>
                  <tr className="border-b border-line bg-bg/50 text-muted">
                    <th scope="col" className="sticky start-0 z-10 min-w-[160px] bg-bg px-3 py-2.5 text-start font-medium">
                      {t("grid.habitCol")}
                    </th>
                    {monthDays.map((day) => {
                      const isToday = day.iso === today;
                      return (
                        <th key={day.iso} scope="col" className="min-w-[28px] px-0.5 py-2 text-center font-medium">
                          <span className="block text-[10px] opacity-70">{day.weekdayInitial}</span>
                          <span
                            className={`inline-grid size-5 place-items-center rounded-full text-[11px] ${
                              isToday ? "bg-accent font-semibold text-white" : "text-fg"
                            }`}
                          >
                            {day.dayNum}
                          </span>
                        </th>
                      );
                    })}
                    <th scope="col" className="px-3 py-2.5 text-center font-medium">
                      {t("grid.streakCol")}
                    </th>
                    <th scope="col" className="px-2 py-2.5 text-end font-medium">
                      <span className="sr-only">{t("grid.editCol")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {habits.map((habit) => {
                    const stats = streakByHabit.get(habit.id) ?? {
                      current: 0,
                      best: 0,
                      totalCompleted: 0,
                      completedToday: false,
                    };
                    return (
                      <tr key={habit.id} className="hover:bg-bg/40">
                        <th scope="row" className="sticky start-0 z-10 bg-surface px-3 py-2.5 text-start font-medium">
                          <div className="flex items-center gap-2">
                            {habit.icon && <span aria-hidden="true">{habit.icon}</span>}
                            <span className="max-w-[130px] truncate" dir="auto">
                              {habit.title}
                            </span>
                          </div>
                        </th>

                        {monthDays.map((day) => {
                          const isFuture = day.iso > today;
                          const done = !isFuture && completedSet.has(`${habit.id}:${day.iso}`);
                          return (
                            <td key={day.iso} className="px-0.5 py-1.5 text-center">
                              <button
                                type="button"
                                disabled={isFuture}
                                onClick={() => void toggleLog(habit.id, day.iso)}
                                aria-pressed={done}
                                aria-label={
                                  isFuture
                                    ? t("grid.cellFutureAria", { title: habit.title, date: day.iso })
                                    : done
                                      ? t("grid.cellCompletedAria", { title: habit.title, date: day.iso })
                                      : t("grid.cellNotCompletedAria", { title: habit.title, date: day.iso })
                                }
                                className={`mx-auto grid size-6 place-items-center rounded-md border transition-colors ${
                                  isFuture ? "cursor-not-allowed opacity-30" : ""
                                }`}
                                style={
                                  done
                                    ? { backgroundColor: habit.color, borderColor: habit.color, color: "#ffffff" }
                                    : { borderColor: "var(--line)", backgroundColor: "var(--bg)" }
                                }
                              >
                                {done && <Check className="size-3 stroke-[3]" aria-hidden="true" />}
                              </button>
                            </td>
                          );
                        })}

                        <td className="whitespace-nowrap px-3 py-2 text-center font-medium">
                          <bdi>
                            🔥 {t("streakDays", { count: stats.current })}{" "}
                            <span className="text-muted">/ {t("streakDays", { count: stats.best })}</span>
                          </bdi>
                        </td>

                        <td className="px-2 py-2 text-end">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingHabit(habit);
                              setModalOpen(true);
                            }}
                            aria-label={t("grid.editHabitAria", { title: habit.title })}
                            className="grid size-7 place-items-center rounded-lg text-muted hover:bg-bg hover:text-fg"
                          >
                            <Pencil className="size-3.5" aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {modalOpen && (
        <HabitModal
          habit={editingHabit}
          onSave={handleSaveHabit}
          onDelete={editingHabit ? handleDeleteHabit : undefined}
          onClose={() => {
            setModalOpen(false);
            setEditingHabit(null);
          }}
        />
      )}
    </div>
  );
}
