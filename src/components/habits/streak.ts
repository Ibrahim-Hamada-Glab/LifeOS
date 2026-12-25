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

/**
 * Computes current and best consecutive-day streaks for one habit from YYYY-MM-DD logs.
 * Current streak counts backwards from today if done today, or from yesterday if not yet done today.
 */
export function computeHabitStreaks(
  logs: readonly HabitLogLike[],
  habitId: string,
  today: string,
): HabitStreakStats {
  const completedDates = new Set<string>();
  for (const log of logs) {
    if (log.habitId === habitId && log.completed) {
      completedDates.add(log.date);
    }
  }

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
