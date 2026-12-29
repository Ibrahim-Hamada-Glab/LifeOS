import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { clearAllData, exportBackup, importBackup } from "@/app/api/backup/backup";
import { getDb } from "@/db/client";
import { calendarEvents, pages } from "@/db/schema";
import { dayEndsAt, dayStartsAt } from "@/lib/date";
import { MAX_TITLE } from "@/lib/limits";
import { runAsTenant } from "@/lib/tenant";
import { runWithTimeZone } from "@/lib/timezone";
import { GuestNotAllowedError, InvalidInputError } from "@/services/errors";
import {
  connectAndSyncCalendar,
  createMeetingNote,
  listCalendarEvents,
  MAX_CALENDAR_RANGE_DAYS,
  syncCalendar,
} from "@/services/integrations/calendar-events";
import { assertIcsUrl, getIcsUrl, getPublicIntegrationSettings, setIcsUrl } from "@/services/integrations/config";
import { fetchIcs, parseIcs } from "@/services/integrations/outlook-ics";
import { getPage, updatePageSchema } from "@/services/pages";

/** Stands in for the cookies of a real request, which only exist inside Next.js. Here nobody is logged in. */
vi.mock("next/headers.js", () => ({ cookies: async () => ({ get: () => undefined }) }));

const SECRET_URL = "https://outlook.office365.com/owa/calendar/abc123/secret-token/calendar.ics";

const calendar = (...events: string[][]) =>
  [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "BEGIN:VTIMEZONE",
    "TZID:Egypt Standard Time",
    "BEGIN:STANDARD",
    "DTSTART:16010101T000000",
    "TZOFFSETFROM:+0200",
    "TZOFFSETTO:+0200",
    "END:STANDARD",
    "END:VTIMEZONE",
    ...events.flatMap((lines) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"]),
    "END:VCALENDAR",
  ].join("\r\n");

const meeting = ["UID:one", "SUMMARY:Planning", "DTSTART:20260310T090000Z", "DTEND:20260310T100000Z"];
const daily = [
  "UID:daily",
  "SUMMARY:Standup",
  "DTSTART;TZID=Egypt Standard Time:20260309T100000",
  "DTEND;TZID=Egypt Standard Time:20260309T101500",
  "RRULE:FREQ=DAILY;COUNT=4",
  "EXDATE;TZID=Egypt Standard Time:20260310T100000",
];
const moved = [
  "UID:daily",
  "SUMMARY:Standup (late)",
  "RECURRENCE-ID;TZID=Egypt Standard Time:20260311T100000",
  "DTSTART;TZID=Egypt Standard Time:20260311T150000",
  "DTEND;TZID=Egypt Standard Time:20260311T151500",
];
const range = [new Date("2026-03-01T00:00:00Z"), new Date("2026-04-01T00:00:00Z")] as const;

const serve = (body: string) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body)));

beforeAll(() => {
  process.env.LIFEOS_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "lifeos-calendar-")), "test.db");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
afterAll(async () => {
  (await getDb()).$client.close();
});

describe("reading a calendar feed", () => {
  it("expands a series with its skipped and moved days, in the feed's time zone", () => {
    const starts = parseIcs(calendar(daily, moved), ...range).map((event) => [event.startsAt, event.title]);
    expect(starts.sort()).toEqual([
      ["2026-03-09T08:00:00.000Z", "Standup"],
      ["2026-03-11T13:00:00.000Z", "Standup (late)"],
      ["2026-03-12T08:00:00.000Z", "Standup"],
    ]);
  });

  it("keeps all-day events as dates, drops cancelled ones and finds Teams links", () => {
    const events = parseIcs(
      calendar(
        ["UID:day", "SUMMARY:Holiday", "DTSTART;VALUE=DATE:20260320", "DTEND;VALUE=DATE:20260321"],
        ["UID:gone", "STATUS:CANCELLED", ...meeting.slice(1)],
        [...meeting, "DESCRIPTION:Join https://teams.microsoft.com/l/meetup-join/19%3ax/0 now"],
      ),
      ...range,
    );
    expect(events.map((event) => event.externalId).sort()).toEqual(["day", "one"]);
    expect(events.find((event) => event.isAllDay)).toMatchObject({ startsAt: "2026-03-20", endsAt: "2026-03-21" });
    expect(events.find((event) => event.externalId === "one")?.joinUrl).toBe(
      "https://teams.microsoft.com/l/meetup-join/19%3ax/0",
    );
  });

  it("refuses something that is not a calendar", () => {
    expect(() => parseIcs("<html></html>", ...range)).toThrow(InvalidInputError);
  });

  it("skips events without a UID or with malformed dates without crashing valid events", () => {
    const events = parseIcs(
      calendar(
        ["SUMMARY:Missing UID", "DTSTART:20260310T090000Z", "DTEND:20260310T100000Z"],
        ["UID:bad-date", "SUMMARY:Broken date", "DTSTART:not-a-date"],
        meeting,
      ),
      ...range,
    );
    expect(events.map((event) => event.externalId)).toEqual(["one"]);
  });

  it("keeps boundary all-day events without DTEND across non-UTC time zones", () => {
    const feed = calendar(
      ["UID:start-edge", "SUMMARY:Start Day", "DTSTART;VALUE=DATE:20260302"],
      ["UID:end-edge", "SUMMARY:End Day", "DTSTART;VALUE=DATE:20260408"],
      ["UID:outside", "SUMMARY:Too Late", "DTSTART;VALUE=DATE:20260409"],
    );
    for (const tz of ["America/New_York", "Asia/Tokyo"]) {
      const from = new Date(dayStartsAt("2026-03-02", tz));
      const to = new Date(dayEndsAt("2026-04-08", tz));
      const ids = parseIcs(feed, from, to, { fromDay: "2026-03-02", toDay: "2026-04-08" })
        .map((event) => event.externalId)
        .sort();
      expect(ids).toEqual(["end-edge", "start-edge"]);
    }
  });
});

describe("the calendar link", () => {
  it.each([
    "http://outlook.office365.com/a.ics",
    "https://127.0.0.1/a.ics",
    "https://169.254.169.254/latest",
    "https://outlook.office365.com.evil.example/a.ics",
    "https://user@outlook.office365.com/a.ics",
    "https://outlook.office365.com:8443/a.ics",
  ])("refuses %s", (url) => {
    expect(() => assertIcsUrl(url)).toThrow(InvalidInputError);
  });

  it("does not follow a redirect to another host", async () => {
    const fetched = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://evil.example/" } }));
    vi.stubGlobal("fetch", fetched);
    await expect(fetchIcs(SECRET_URL)).rejects.toThrow(InvalidInputError);
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});

describe("calendar sync", () => {
  it("updates without duplicating, drops removed events and keeps the meeting note", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-09T06:00:00Z") });
    await setIcsUrl(SECRET_URL);
    serve(calendar(meeting, daily));
    await syncCalendar();
    const planning = (await listCalendarEvents("2026-03-10", "2026-03-10")).find((event) => event.title === "Planning")!;
    const { pageId } = await createMeetingNote(planning.id);
    expect(await createMeetingNote(planning.id)).toEqual({ pageId });
    expect((await getPage(pageId)).title).toContain("Planning");

    vi.setSystemTime(new Date("2026-03-09T07:00:00Z"));
    serve(calendar(meeting.map((line) => line.replace("Planning", "Review"))));
    await syncCalendar();
    const rows = await (await getDb()).select().from(calendarEvents).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: planning.id, title: "Review", linkedPageId: pageId });
  });

  it("keeps the link out of what the browser and a backup see, and preserves surviving meeting-note links on restore", async () => {
    const db = await getDb();
    const before = await db.select().from(calendarEvents).all();
    expect(before[0]?.linkedPageId).toBeTruthy();
    const linkedPageId = before[0]!.linkedPageId!;

    expect(JSON.stringify(await getPublicIntegrationSettings())).not.toContain("secret-token");
    const backup = await exportBackup();
    expect(JSON.stringify(backup)).not.toContain("secret-token");
    expect(backup.data).not.toHaveProperty("calendarEvents");

    await importBackup(backup);
    expect(await getIcsUrl()).toBe(SECRET_URL);
    const afterSame = await db.select().from(calendarEvents).all();
    expect(afterSame[0]?.linkedPageId).toBe(linkedPageId);

    // Restoring an older backup that lacks the meeting note clears linkedPageId instead of leaving a dangling FK.
    const olderBackup = {
      ...backup,
      data: { ...backup.data, pages: backup.data.pages.filter((row) => row.id !== linkedPageId) },
    };
    await importBackup(olderBackup);
    const afterOlder = await db.select().from(calendarEvents).all();
    expect(afterOlder[0]?.linkedPageId).toBeNull();
  });

  it("truncates long meeting note titles to MAX_TITLE and avoids duplicate notes on concurrent clicks", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-09T06:00:00Z") });
    const longTitle = "Q".repeat(450);
    await setIcsUrl(SECRET_URL);
    serve(calendar(["UID:long", `SUMMARY:${longTitle}`, "DTSTART:20260310T090000Z", "DTEND:20260310T100000Z"]));
    await syncCalendar();
    const [event] = await listCalendarEvents("2026-03-10", "2026-03-10");
    const db = await getDb();
    const pagesBefore = (await db.select().from(pages).all()).length;

    const [first, second] = await Promise.all([createMeetingNote(event.id), createMeetingNote(event.id)]);
    expect(first).toEqual(second);
    expect((await db.select().from(pages).all()).length).toBe(pagesBefore + 1);

    const created = await getPage(first.pageId);
    expect(created.title.length).toBeLessThanOrEqual(MAX_TITLE);
    expect(() => updatePageSchema.parse({ title: created.title })).not.toThrow();
  });

  it("keeps the existing calendar intact if connecting a new link fails", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-09T06:00:00Z") });
    await setIcsUrl(SECRET_URL);
    serve(calendar(meeting));
    await syncCalendar();

    const brokenUrl = "https://outlook.office365.com/owa/calendar/other/broken-token/calendar.ics";
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Not Found", { status: 404 })));
    await expect(connectAndSyncCalendar(brokenUrl)).rejects.toThrow(InvalidInputError);

    expect(await getIcsUrl()).toBe(SECRET_URL);
    const events = await listCalendarEvents("2026-03-10", "2026-03-10");
    expect(events).toHaveLength(1);
    expect(events[0]?.title).toBe("Planning");
  });

  it("rejects inverted or overly wide calendar ranges", async () => {
    await expect(listCalendarEvents("2026-03-15", "2026-03-10")).rejects.toMatchObject({
      code: "calendarRangeInvalid",
    });
    await expect(listCalendarEvents("2026-01-01", "2028-01-01")).rejects.toMatchObject({
      code: "calendarRangeInvalid",
      params: { maxDays: MAX_CALENDAR_RANGE_DAYS },
    });
  });

  it("handles timezone-aware all-day sync without dropping edge days", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-09T12:00:00Z") });
    await runWithTimeZone("America/New_York", async () => {
      serve(calendar(["UID:edge-ny", "SUMMARY:NY Start", "DTSTART;VALUE=DATE:20260302"]));
      await connectAndSyncCalendar(SECRET_URL);
      const events = await listCalendarEvents("2026-03-02", "2026-03-02");
      expect(events.map((e) => e.title)).toEqual(["NY Start"]);
    });
  });

  it("is refused for guests", async () => {
    await runAsTenant("guest-1", async () => {
      await expect(getPublicIntegrationSettings()).rejects.toThrow(GuestNotAllowedError);
      await expect(listCalendarEvents("2026-03-01", "2026-03-31")).rejects.toThrow(GuestNotAllowedError);
    });
  });

  it("forgets the events on disconnect and on clear", async () => {
    await setIcsUrl(null);
    const db = await getDb();
    expect(await db.select().from(calendarEvents).where(eq(calendarEvents.provider, "outlook_ics")).all()).toEqual([]);
    await setIcsUrl(SECRET_URL);
    await clearAllData();
    expect(await getIcsUrl()).toBeNull();
  });
});
