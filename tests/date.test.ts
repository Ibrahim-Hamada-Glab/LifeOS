import { describe, expect, test, vi } from "vitest";
import { buildSystemPrompt } from "@/app/api/chat/_lib/prompt";
import {
  beginJournalDateSwitch,
  commitJournalDateSwitch,
  createJournalSwitchTracker,
  finishJournalDateSwitch,
  resolveJournalInitialDateSync,
} from "@/components/habits/journal-markdown";
import {
  buildTimezoneCookie,
  readCookieValue,
  shouldRefreshForTimezone,
} from "@/components/shell/timezone-sync";
import {
  addDays,
  addMonths,
  currentHour,
  dayEndsAt,
  dayStartsAt,
  isValidTimeZone,
  localDayRangeUtc,
  msUntilNextMinute,
  nextRecurrenceDate,
  parseTimeZone,
  reconcileCalendarDatesOnTodayChange,
  reconcileDateOnTodayChange,
  TIMEZONE_COOKIE,
  toDateInTimeZone,
  toLocalDate,
  todayLocal,
  weekdayOfIsoDate,
} from "@/lib/date";
import { formatDate } from "@/i18n/format";
import { runWithTimeZone, timeZoneFromCookieHeader } from "@/lib/timezone";

const lastMomentOf = (isoDate: string, tz?: string) => toDateInTimeZone(new Date(dayEndsAt(isoDate, tz) - 1), tz);
const firstMomentAfter = (isoDate: string, tz?: string) => toDateInTimeZone(new Date(dayEndsAt(isoDate, tz)), tz);

test("a day ends exactly when the next local day starts", () => {
  expect(lastMomentOf("2026-12-25")).toBe("2026-12-25");
  expect(firstMomentAfter("2026-12-25")).toBe("2026-12-26");
});

test("a day at the end of a month or year ends on the first of the next", () => {
  expect(firstMomentAfter("2026-02-28")).toBe("2026-03-01");
  expect(firstMomentAfter("2026-12-31")).toBe("2027-01-01");
});

test("addMonths clamps month-end dates to the target month's last day", () => {
  expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
  expect(addMonths("2024-01-31", 1)).toBe("2024-02-29");
  expect(addMonths("2026-08-31", 1)).toBe("2026-09-30");
  expect(addMonths("2026-12-15", 1)).toBe("2027-01-15");
  expect(addMonths("2026-01-31", 2)).toBe("2026-03-31");
});

test("nextRecurrenceDate advances by rule and interval, falling back to today when undated", () => {
  expect(nextRecurrenceDate("daily", 1, "2026-03-01")).toBe("2026-03-02");
  expect(nextRecurrenceDate("daily", 3, "2026-03-01")).toBe("2026-03-04");
  expect(nextRecurrenceDate("weekly", 1, "2026-03-01")).toBe("2026-03-08");
  expect(nextRecurrenceDate("weekly", 2, "2026-03-01")).toBe("2026-03-15");
  expect(nextRecurrenceDate("monthly", 1, "2026-01-31")).toBe("2026-02-28");
  expect(nextRecurrenceDate("daily", 1, null, "2026-05-10")).toBe("2026-05-11");
  expect(nextRecurrenceDate("weekly", 1, null, "2026-05-10")).toBe("2026-05-17");
  expect(nextRecurrenceDate("monthly", 1, null, "2026-05-10")).toBe("2026-06-10");
});

test("localDayRangeUtc covers exactly [dayStartsAt, dayEndsAt)", () => {
  const { startIso, endIso } = localDayRangeUtc("2026-06-15");
  expect(Date.parse(startIso)).toBe(dayStartsAt("2026-06-15"));
  expect(Date.parse(endIso)).toBe(dayEndsAt("2026-06-15"));
  expect(toLocalDate(new Date(Date.parse(startIso)))).toBe("2026-06-15");
  expect(toLocalDate(new Date(Date.parse(endIso) - 1))).toBe("2026-06-15");
});

describe("IANA timezone handling and DST boundaries", () => {
  test("validates and parses encoded IANA timezone cookies safely", () => {
    expect(isValidTimeZone("Africa/Cairo")).toBe(true);
    expect(isValidTimeZone("America/New_York")).toBe(true);
    expect(isValidTimeZone("Europe/London")).toBe(true);
    expect(isValidTimeZone("Invalid/Zone")).toBe(false);
    expect(isValidTimeZone("Cairo")).toBe(false);
    expect(isValidTimeZone("")).toBe(false);
    expect(isValidTimeZone("A".repeat(80))).toBe(false);

    expect(parseTimeZone("America%2FNew_York")).toBe("America/New_York");
    expect(parseTimeZone("Africa/Cairo")).toBe("Africa/Cairo");
    expect(parseTimeZone("%E0%A4%A")).toBeNull();
    expect(parseTimeZone("Not/Real")).toBeNull();

    expect(timeZoneFromCookieHeader("foo=1; lifeos_tz=Europe%2FLondon; bar=2")).toBe("Europe/London");
    expect(timeZoneFromCookieHeader("lifeos_tz=bad; lifeos_tz=America%2FNew_York")).toBe("America/New_York");
    expect(timeZoneFromCookieHeader("lifeos_tz=Invalid/Zone")).toBeNull();
    expect(timeZoneFromCookieHeader(null)).toBeNull();
  });

  test("resolves the same UTC instant to different local dates and hours across Cairo, London, and New York", () => {
    // 2026-12-26 23:23 UTC = Sun Dec 27 01:23 Cairo, Sat Dec 26 23:23 London, Sat Dec 26 18:23 New York
    const instant = new Date("2026-12-26T23:23:00.000Z");

    expect(toDateInTimeZone(instant, "Africa/Cairo")).toBe("2026-12-27");
    expect(currentHour(instant, "Africa/Cairo")).toBe(1);

    expect(toDateInTimeZone(instant, "Europe/London")).toBe("2026-12-26");
    expect(currentHour(instant, "Europe/London")).toBe(23);

    expect(toDateInTimeZone(instant, "America/New_York")).toBe("2026-12-26");
    expect(currentHour(instant, "America/New_York")).toBe(18);
  });

  test("computes exact day boundaries across DST transitions (including Egypt midnight spring-forward and US 23h/25h days)", () => {
    const cases: Array<{ tz: string; date: string; expectedHours: number }> = [
      // Africa/Cairo winter (UTC+2, 24h)
      { tz: "Africa/Cairo", date: "2026-12-27", expectedHours: 24 },
      // Africa/Cairo DST spring-forward at midnight (last Friday of April 2026: Apr 24 skips 00:00->01:00 -> 23h)
      { tz: "Africa/Cairo", date: "2026-04-24", expectedHours: 23 },
      // Africa/Cairo DST fall-back (last Thursday of October 2026: Oct 29 -> 25h)
      { tz: "Africa/Cairo", date: "2026-10-29", expectedHours: 25 },
      // America/New_York spring-forward (Mar 8, 2026 -> 23h) and fall-back (Nov 1, 2026 -> 25h)
      { tz: "America/New_York", date: "2026-03-08", expectedHours: 23 },
      { tz: "America/New_York", date: "2026-11-01", expectedHours: 25 },
      // Europe/London spring-forward (Mar 29, 2026 -> 23h)
      { tz: "Europe/London", date: "2026-03-29", expectedHours: 23 },
      // Fractional offsets: Asia/Kolkata (+05:30) and Pacific/Chatham (+12:45)
      { tz: "Asia/Kolkata", date: "2026-06-15", expectedHours: 24 },
      { tz: "Pacific/Chatham", date: "2026-06-15", expectedHours: 24 },
      // America/Havana fall-back occurs at 00:00 midnight (repeated midnight -> 25h)
      { tz: "America/Havana", date: "2026-11-01", expectedHours: 25 },
    ];

    for (const { tz, date, expectedHours } of cases) {
      const start = dayStartsAt(date, tz);
      const end = dayEndsAt(date, tz);
      expect((end - start) / 3_600_000, `${tz} ${date}`).toBe(expectedHours);
      expect(toDateInTimeZone(new Date(start - 1), tz), `${tz} ${date} start-1`).toBe(addDays(date, -1));
      expect(toDateInTimeZone(new Date(start), tz), `${tz} ${date} start`).toBe(date);
      expect(toDateInTimeZone(new Date(end - 1), tz), `${tz} ${date} end-1`).toBe(date);
      expect(toDateInTimeZone(new Date(end), tz), `${tz} ${date} end`).toBe(addDays(date, 1));
    }

    // International Date Line skipped dates (Pacific/Apia skipped 2011-12-30; Pacific/Kiritimati skipped 1994-12-31)
    // must produce an exact empty half-open range [transition, transition) without bleeding into adjacent days.
    const apiaRange = localDayRangeUtc("2011-12-30", "Pacific/Apia");
    expect(apiaRange.startIso).toBe("2011-12-30T10:00:00.000Z");
    expect(apiaRange.endIso).toBe("2011-12-30T10:00:00.000Z");
    expect(localDayRangeUtc("2011-12-29", "Pacific/Apia").endIso).toBe("2011-12-30T10:00:00.000Z");
    expect(localDayRangeUtc("2011-12-31", "Pacific/Apia").startIso).toBe("2011-12-30T10:00:00.000Z");

    const kiritimatiRange = localDayRangeUtc("1994-12-31", "Pacific/Kiritimati");
    expect(kiritimatiRange.startIso).toBe(kiritimatiRange.endIso);
    expect(localDayRangeUtc("1994-12-30", "Pacific/Kiritimati").endIso).toBe(kiritimatiRange.startIso);
    expect(localDayRangeUtc("1995-01-01", "Pacific/Kiritimati").startIso).toBe(kiritimatiRange.endIso);
  });

  test("isolates concurrent per-request timezone scopes via AsyncLocalStorage", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-26T23:23:00.000Z"));
      const [cairo, newYork, london] = await Promise.all([
        runWithTimeZone("Africa/Cairo", async () => {
          await Promise.resolve();
          return { today: todayLocal(), hour: currentHour() };
        }),
        runWithTimeZone("America/New_York", async () => {
          await Promise.resolve();
          return { today: todayLocal(), hour: currentHour() };
        }),
        runWithTimeZone("Europe/London", async () => {
          await Promise.resolve();
          return { today: todayLocal(), hour: currentHour() };
        }),
      ]);

      expect(cairo).toEqual({ today: "2026-12-27", hour: 1 });
      expect(newYork).toEqual({ today: "2026-12-26", hour: 18 });
      expect(london).toEqual({ today: "2026-12-26", hour: 23 });
    } finally {
      vi.useRealTimers();
    }
  });

  test("builds and checks browser timezone cookies without triggering refresh loops", () => {
    expect(buildTimezoneCookie("America/New_York", true)).toBe(
      `${TIMEZONE_COOKIE}=America%2FNew_York; Path=/; Max-Age=31536000; SameSite=Lax; Secure`,
    );
    expect(buildTimezoneCookie("Africa/Cairo", false)).toBe(
      `${TIMEZONE_COOKIE}=Africa%2FCairo; Path=/; Max-Age=31536000; SameSite=Lax`,
    );
    expect(readCookieValue("a=1; lifeos_tz=America%2FNew_York; b=2", TIMEZONE_COOKIE)).toBe("America%2FNew_York");
    expect(readCookieValue("a=1; b=2", TIMEZONE_COOKIE)).toBeNull();

    // Refreshes once when browser TZ differs from server TZ and the cookie persisted.
    expect(shouldRefreshForTimezone("America/New_York", "Africa/Cairo", "America/New_York", null)).toBe(true);
    // Does not refresh again for the same transition (prevents infinite loops).
    expect(
      shouldRefreshForTimezone("America/New_York", "Africa/Cairo", "America/New_York", "Africa/Cairo->America/New_York"),
    ).toBe(false);
    // Does not refresh if cookies are blocked and failed to persist.
    expect(shouldRefreshForTimezone("America/New_York", "Africa/Cairo", null, null)).toBe(false);
    // Does not refresh when server already matches browser.
    expect(shouldRefreshForTimezone("Europe/London", "Europe/London", "Europe/London", null)).toBe(false);
  });

  test("formats Dashboard clock time in the active timezone and schedules minute-boundary ticks", () => {
    const instantMs = Date.parse("2026-12-26T23:23:40.000Z");
    const cairoEn = formatDate("en", instantMs, { hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" });
    const nyEn = formatDate("en", instantMs, { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
    const cairoAr = formatDate("ar", instantMs, { hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" });

    expect(cairoEn).toMatch(/1:23\s*AM/i);
    expect(nyEn).toMatch(/6:23\s*PM/i);
    expect(cairoAr).toMatch(/1:23/);

    expect(msUntilNextMinute(Date.parse("2026-12-26T23:23:00.000Z"))).toBe(60_050);
    expect(msUntilNextMinute(Date.parse("2026-12-26T23:23:40.000Z"))).toBe(20_050);
    expect(msUntilNextMinute(Date.parse("2026-12-26T23:23:59.999Z"))).toBe(51);
  });

  test("derives matching weekday in buildSystemPrompt per request timezone and reconciles SSR today updates", async () => {
    expect(weekdayOfIsoDate("2026-12-26")).toBe("Saturday");
    expect(weekdayOfIsoDate("2026-12-27")).toBe("Sunday");

    expect(reconcileDateOnTodayChange("2026-12-27", "2026-12-27", "2026-12-26")).toBe("2026-12-26");
    expect(reconcileDateOnTodayChange("2026-12-10", "2026-12-27", "2026-12-26")).toBe("2026-12-10");

    // Calendar keeps cursorDate + selectedDate coupled: both move only when both were still on prevToday.
    expect(reconcileCalendarDatesOnTodayChange("2026-12-31", "2026-12-31", "2026-12-31", "2027-01-01")).toEqual({
      cursorDate: "2027-01-01",
      selectedDate: "2027-01-01",
    });
    expect(reconcileCalendarDatesOnTodayChange("2026-12-31", "2026-12-15", "2026-12-31", "2027-01-01")).toEqual({
      cursorDate: "2026-12-31",
      selectedDate: "2026-12-15",
    });
    expect(reconcileCalendarDatesOnTodayChange("2026-11-01", "2026-12-31", "2026-12-31", "2027-01-01")).toEqual({
      cursorDate: "2026-11-01",
      selectedDate: "2026-12-31",
    });

    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-26T23:23:00.000Z"));
      const cairoPrompt = await runWithTimeZone("Africa/Cairo", () => buildSystemPrompt(null));
      const nyPrompt = await runWithTimeZone("America/New_York", () => buildSystemPrompt(null));
      expect(cairoPrompt).toContain("Today is Sunday, 2026-12-27 (local time).");
      expect(nyPrompt).toContain("Today is Saturday, 2026-12-26 (local time).");
    } finally {
      vi.useRealTimers();
    }
  });

  test("guards in-flight journal date switches and cancels back to activeDate cleanly on rollover or click", () => {
    const noUnsaved = () => false;

    // 1) Normal rollover while idle on prevInitial switches to nextInitial.
    const idle = createJournalSwitchTracker("2026-12-27");
    expect(resolveJournalInitialDateSync(idle, "2026-12-27", "2026-12-26", null, noUnsaved)).toBe("2026-12-26");
    expect(resolveJournalInitialDateSync(idle, "2026-12-27", "2026-12-26", "2026-12-20", noUnsaved)).toBeNull();
    expect(resolveJournalInitialDateSync(idle, "2026-12-27", "2026-12-26", null, (d) => d === "2026-12-27")).toBeNull();

    // 2) Manual in-flight switch to another date ("2026-12-20") is NOT aborted by an SSR initialDate rollover.
    const manual = createJournalSwitchTracker("2026-12-27");
    const started = beginJournalDateSwitch(manual, "2026-12-20");
    expect(started).toEqual({ action: "fetch", seq: 1 });
    expect(beginJournalDateSwitch(manual, "2026-12-20")).toEqual({ action: "ignore" });
    expect(resolveJournalInitialDateSync(manual, "2026-12-27", "2026-12-26", null, noUnsaved)).toBeNull();
    expect(commitJournalDateSwitch(manual, 1, "2026-12-20")).toBe(true);
    expect(manual).toEqual({ activeDate: "2026-12-20", pendingDate: null, seq: 1 });

    // 3) Switching back to activeDate ("2026-12-26") while prevInitial ("2026-12-27") is in flight cancels the stale fetch.
    const reverting = createJournalSwitchTracker("2026-12-26");
    const stale = beginJournalDateSwitch(reverting, "2026-12-27");
    expect(stale).toEqual({ action: "fetch", seq: 1 });
    // Unsaved edits on activeDate also block rollover.
    expect(resolveJournalInitialDateSync(reverting, "2026-12-27", "2026-12-26", null, (d) => d === "2026-12-26")).toBeNull();
    // Without unsaved edits, rollover targets "2026-12-26", which cancels the in-flight "2026-12-27" switch.
    const rolloverTarget = resolveJournalInitialDateSync(reverting, "2026-12-27", "2026-12-26", null, noUnsaved);
    expect(rolloverTarget).toBe("2026-12-26");
    expect(beginJournalDateSwitch(reverting, rolloverTarget!)).toEqual({ action: "cancel" });
    expect(reverting.pendingDate).toBeNull();
    // When the stale request finally resolves, it cannot commit or clear a newer pending switch.
    expect(commitJournalDateSwitch(reverting, 1, "2026-12-27")).toBe(false);
    expect(reverting.activeDate).toBe("2026-12-26");

    // 4) Superseded request's finishJournalDateSwitch does not clear a newer request's pendingDate.
    const race = createJournalSwitchTracker("2026-12-26");
    const req1 = beginJournalDateSwitch(race, "2026-12-25");
    const req2 = beginJournalDateSwitch(race, "2026-12-24");
    expect(req1).toEqual({ action: "fetch", seq: 1 });
    expect(req2).toEqual({ action: "fetch", seq: 2 });
    finishJournalDateSwitch(race, 1);
    expect(race.pendingDate).toBe("2026-12-24");
    finishJournalDateSwitch(race, 2);
    expect(race.pendingDate).toBeNull();
  });
});
