/** Formats a date as YYYY-MM-DD in the local time zone (not UTC). */
export function toLocalDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export const todayLocal = () => toLocalDate(new Date());

export function addDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  return toLocalDate(new Date(year, month - 1, day + days));
}

/** Adds calendar months to a YYYY-MM-DD local date, clamping to the target month's last day. */
export function addMonths(isoDate: string, months: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const targetMonthIndex = month - 1 + months;
  const lastDay = new Date(year, targetMonthIndex + 1, 0).getDate();
  return toLocalDate(new Date(year, targetMonthIndex, Math.min(day, lastDay)));
}

export type ActiveRecurrenceRule = "daily" | "weekly" | "monthly";

/** Computes the next local YYYY-MM-DD due date for a recurring task. */
export function nextRecurrenceDate(
  rule: ActiveRecurrenceRule,
  interval: number,
  baseDueDate: string | null,
  today: string = todayLocal(),
): string {
  const step = Math.max(1, Math.trunc(interval));
  const anchor = baseDueDate ?? today;
  if (rule === "daily") return addDays(anchor, step);
  if (rule === "weekly") return addDays(anchor, step * 7);
  return addMonths(anchor, step);
}

/** The moment a YYYY-MM-DD day starts in the local time zone, in epoch milliseconds. */
export function dayStartsAt(isoDate: string): number {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(year, month - 1, day).getTime();
}

/** The moment a YYYY-MM-DD day ends in the local time zone, in epoch milliseconds. */
export function dayEndsAt(isoDate: string): number {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(year, month - 1, day + 1).getTime();
}

/** Half-open UTC ISO range [startIso, endIso) covering a local YYYY-MM-DD day. */
export function localDayRangeUtc(isoDate: string): { startIso: string; endIso: string } {
  return {
    startIso: new Date(dayStartsAt(isoDate)).toISOString(),
    endIso: new Date(dayEndsAt(isoDate)).toISOString(),
  };
}
