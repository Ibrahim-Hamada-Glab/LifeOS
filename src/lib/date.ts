/** Cookie storing the browser's IANA timezone (e.g. "America/New_York", "Europe/London", "Africa/Cairo"). */
export const TIMEZONE_COOKIE = "lifeos_tz";

/** Fallback IANA timezone used on Vercel when no browser cookie or LIFEOS_TIMEZONE env var is present. */
export const DEFAULT_TIMEZONE = "Africa/Cairo";

const MAX_TIMEZONE_LENGTH = 64;
const MAX_CACHE_ENTRIES = 128;

const validTimeZoneCache = new Map<string, boolean>();
const partsFormatterCache = new Map<string, Intl.DateTimeFormat>();

let activeTimeZoneReader: (() => string | undefined) | null = null;

/** Registers a server-side per-request timezone reader (Node/Next.js AsyncLocalStorage). */
export function registerTimeZoneReader(reader: (() => string | undefined) | null): void {
  activeTimeZoneReader = reader;
}

/** Returns the active per-request IANA timezone, or undefined outside a server timezone scope. */
export function getActiveTimeZone(): string | undefined {
  return activeTimeZoneReader?.();
}

/** Checks whether a string is a valid IANA timezone recognized by Intl.DateTimeFormat. */
export function isValidTimeZone(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_TIMEZONE_LENGTH) return false;
  const cached = validTimeZoneCache.get(trimmed);
  if (cached !== undefined) return cached;
  let valid = false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    valid = true;
  } catch {
    valid = false;
  }
  if (validTimeZoneCache.size >= MAX_CACHE_ENTRIES) validTimeZoneCache.clear();
  validTimeZoneCache.set(trimmed, valid);
  return valid;
}

/** Safely decodes (e.g. from a cookie) and validates an IANA timezone string, returning null if invalid. */
export function parseTimeZone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let decoded = value.trim();
  if (!decoded || decoded.length > MAX_TIMEZONE_LENGTH * 3) return null;
  if (decoded.includes("%")) {
    try {
      decoded = decodeURIComponent(decoded).trim();
    } catch {
      return null;
    }
  }
  return isValidTimeZone(decoded) ? decoded : null;
}

function getPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = partsFormatterCache.get(timeZone);
  if (!formatter) {
    if (partsFormatterCache.size >= MAX_CACHE_ENTRIES) partsFormatterCache.clear();
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    partsFormatterCache.set(timeZone, formatter);
  }
  return formatter;
}

type ZonedDateParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function zonedParts(date: Date, timeZone: string): ZonedDateParts {
  const parts = getPartsFormatter(timeZone).formatToParts(date);
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const part of parts) {
    if (part.type === "year") year = Number(part.value);
    else if (part.type === "month") month = Number(part.value);
    else if (part.type === "day") day = Number(part.value);
    else if (part.type === "hour") hour = Number(part.value) % 24;
    else if (part.type === "minute") minute = Number(part.value);
    else if (part.type === "second") second = Number(part.value);
  }
  return { year, month, day, hour, minute, second };
}

function formatYmd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function resolveTimeZone(timeZone?: string): string | undefined {
  if (timeZone) return isValidTimeZone(timeZone) ? timeZone.trim() : undefined;
  return getActiveTimeZone();
}

/**
 * Formats a Date object as YYYY-MM-DD in the runtime's local calendar.
 * Use this for local calendar Date instances created via `new Date(y, m - 1, d)`.
 */
export function toLocalDate(date: Date): string {
  return formatYmd(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

/**
 * Formats a UTC instant (Date) as YYYY-MM-DD in the given or active request IANA timezone,
 * falling back to the runtime's local timezone when none is set.
 */
export function toDateInTimeZone(date: Date, timeZone?: string): string {
  const tz = resolveTimeZone(timeZone);
  if (!tz) return toLocalDate(date);
  const { year, month, day } = zonedParts(date, tz);
  return formatYmd(year, month, day);
}

/** Today's YYYY-MM-DD date in the active request/browser timezone (or local runtime fallback). */
export const todayLocal = (timeZone?: string): string => toDateInTimeZone(new Date(), timeZone);

/** Returns the current wall-clock hour (0-23) in the active request/browser timezone. */
export function currentHour(date: Date = new Date(), timeZone?: string): number {
  const tz = resolveTimeZone(timeZone);
  if (!tz) return date.getHours();
  return zonedParts(date, tz).hour;
}

const EN_WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** English weekday name for a YYYY-MM-DD calendar date (timezone-independent). */
export function weekdayOfIsoDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  return EN_WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()];
}

/**
 * When SSR updates `today` (e.g. after TimezoneSync refreshes or midnight rollover),
 * advance date state that was still pinned to the previous `today` while preserving manual selections.
 */
export function reconcileDateOnTodayChange(currentDate: string, prevToday: string, nextToday: string): string {
  return currentDate === prevToday ? nextToday : currentDate;
}

/**
 * Reconciles a paired calendar cursor + selected date when SSR `today` changes.
 * Only advances them to `nextToday` when both were still pinned to `prevToday`, preventing
 * a manually clicked day in the current week/month from being scrolled out of view.
 */
export function reconcileCalendarDatesOnTodayChange(
  cursorDate: string,
  selectedDate: string,
  prevToday: string,
  nextToday: string,
): { cursorDate: string; selectedDate: string } {
  if (cursorDate === prevToday && selectedDate === prevToday) {
    return { cursorDate: nextToday, selectedDate: nextToday };
  }
  return { cursorDate, selectedDate };
}

/** Milliseconds until just past the next wall-clock minute boundary (for minute-aligned clocks). */
export function msUntilNextMinute(nowMs: number): number {
  const remainder = ((nowMs % 60_000) + 60_000) % 60_000;
  return 60_000 - remainder + 50;
}

/** Adds calendar days to a YYYY-MM-DD date using pure UTC calendar math (immune to DST). */
export function addDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return formatYmd(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
}

/** Adds calendar months to a YYYY-MM-DD date, clamping to the target month's last day. */
export function addMonths(isoDate: string, months: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const targetMonthIndex = month - 1 + months;
  const lastDay = new Date(Date.UTC(year, targetMonthIndex + 1, 0)).getUTCDate();
  const next = new Date(Date.UTC(year, targetMonthIndex, Math.min(day, lastDay)));
  return formatYmd(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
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

function timeZoneOffsetMs(epochMs: number, timeZone: string): number {
  const wholeSecMs = Math.floor(epochMs / 1000) * 1000;
  const p = zonedParts(new Date(wholeSecMs), timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - wholeSecMs;
}

/**
 * The exact epoch millisecond when a YYYY-MM-DD day begins in the given/active IANA timezone.
 * Handles DST spring-forward midnight gaps (e.g. Africa/Cairo) and fall-back repeated midnights.
 */
export function dayStartsAt(isoDate: string, timeZone?: string): number {
  const [year, month, day] = isoDate.split("-").map(Number);
  const tz = resolveTimeZone(timeZone);
  if (!tz) return new Date(year, month - 1, day).getTime();

  const targetUtc = Date.UTC(year, month - 1, day, 0, 0, 0);
  let candidate = targetUtc - timeZoneOffsetMs(targetUtc, tz);
  candidate = targetUtc - timeZoneOffsetMs(candidate, tz);

  // Fast path: holds for all non-midnight-DST days and most spring-forward midnight gaps.
  if (toDateInTimeZone(new Date(candidate), tz) === isoDate && toDateInTimeZone(new Date(candidate - 1), tz) < isoDate) {
    return candidate;
  }

  // Exact binary search at 1-second resolution over +-36h from targetUtc so both midnight DST shifts
  // and 24-hour International Date Line skips (e.g. Pacific/Apia 2011-12-30) are always bracketed.
  let lo = Math.floor((targetUtc - 36 * 3_600_000) / 1000);
  let hi = Math.ceil((targetUtc + 36 * 3_600_000) / 1000);
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (toDateInTimeZone(new Date(mid * 1000), tz) < isoDate) lo = mid + 1;
    else hi = mid;
  }
  return lo * 1000;
}

/** The exact epoch millisecond when a YYYY-MM-DD day ends (= when the next local day starts). */
export function dayEndsAt(isoDate: string, timeZone?: string): number {
  return dayStartsAt(addDays(isoDate, 1), timeZone);
}

/** Half-open UTC ISO range [startIso, endIso) covering a YYYY-MM-DD day in the given/active timezone. */
export function localDayRangeUtc(isoDate: string, timeZone?: string): { startIso: string; endIso: string } {
  return {
    startIso: new Date(dayStartsAt(isoDate, timeZone)).toISOString(),
    endIso: new Date(dayEndsAt(isoDate, timeZone)).toISOString(),
  };
}
