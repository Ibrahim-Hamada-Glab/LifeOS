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

/** The moment a YYYY-MM-DD day ends in the local time zone, in epoch milliseconds. */
export function dayEndsAt(isoDate: string): number {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(year, month - 1, day + 1).getTime();
}
