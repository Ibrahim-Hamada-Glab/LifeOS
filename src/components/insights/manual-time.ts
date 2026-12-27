import { dayStartsAt, toDateInTimeZone } from "@/lib/date";

const MINUTE_MS = 60_000;
/** Far enough from midnight that the longest session stays inside its day. */
const MIDDAY_MS = 12 * 60 * MINUTE_MS;

/** Start and end of a focus session entered by hand. Today's ends now; an earlier day's ends around midday. */
export function manualSessionTimes(date: string, minutes: number, now: Date, timeZone?: string) {
  const isToday = date === toDateInTimeZone(now, timeZone);
  const end = isToday ? now.getTime() : dayStartsAt(date, timeZone) + MIDDAY_MS;
  return {
    startedAt: new Date(end - minutes * MINUTE_MS).toISOString(),
    completedAt: new Date(end).toISOString(),
  };
}
