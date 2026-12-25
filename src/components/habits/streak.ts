import { addDays } from "@/lib/date";

export type HabitLogLike = {
  habitId: string;
  date: string;
  completed: boolean;
};

export type HabitStreakStats = {
  current: number;
  best: number;
  totalCompleted: number;
  completedToday: boolean;
};

function computeStreaksFromDates(completedDates: ReadonlySet<string>, today: string): HabitStreakStats {
  const completedToday = completedDates.has(today);
  let current = 0;
  let cursor = completedToday ? today : addDays(today, -1);
  if (completedDates.has(cursor)) {
    while (completedDates.has(cursor)) {
      current += 1;
      cursor = addDays(cursor, -1);
    }
  }

  const sorted = [...completedDates].sort();
  let best = 0;
  let run = 0;
  let prev: string | null = null;
  for (const date of sorted) {
    if (prev !== null && addDays(prev, 1) === date) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > best) best = run;
    prev = date;
  }

  return {
    current,
    best,
    totalCompleted: completedDates.size,
    completedToday,
  };
}

/**
 * Computes current and best consecutive-day streaks for one habit from YYYY-MM-DD logs.
 * Ignores future dates (log.date > today) so future check-offs cannot inflate streaks.
 */
export function computeHabitStreaks(
  logs: readonly HabitLogLike[],
  habitId: string,
  today: string,
): HabitStreakStats {
  const completedDates = new Set<string>();
  for (const log of logs) {
    if (log.habitId === habitId && log.completed && log.date <= today) {
      completedDates.add(log.date);
    }
  }
  return computeStreaksFromDates(completedDates, today);
}

/**
 * Computes streaks for all habits in a single pass over `logs` (O(logs) grouping).
 */
export function computeAllHabitStreaks(
  logs: readonly HabitLogLike[],
  habitIds: readonly string[],
  today: string,
): Map<string, HabitStreakStats> {
  const datesByHabit = new Map<string, Set<string>>();
  for (const id of habitIds) {
    datesByHabit.set(id, new Set<string>());
  }
  for (const log of logs) {
    if (!log.completed || log.date > today) continue;
    const set = datesByHabit.get(log.habitId);
    if (set) set.add(log.date);
  }
  const result = new Map<string, HabitStreakStats>();
  for (const [id, dates] of datesByHabit) {
    result.set(id, computeStreaksFromDates(dates, today));
  }
  return result;
}
