import { and, asc, eq, gt, gte, lt, lte, ne, or, sql } from "drizzle-orm";
import { calendarEvents, OWNER_TENANT, settings } from "@/db/schema";
import { formatDate } from "@/i18n/format";
import { addDays, dayEndsAt, dayStartsAt, getActiveTimeZone, localDayRangeUtc, toDateInTimeZone, todayLocal } from "@/lib/date";
import { found, InvalidInputError } from "@/services/errors";
import { createPage } from "@/services/pages";
import { getOwnerDb } from "@/services/scope";
import { getSettings } from "@/services/settings";
import { getIcsUrl, ICS_SYNCED_KEY } from "./config";
import { fetchIcs, parseIcs } from "./outlook-ics";

const PROVIDER = "outlook_ics";
const SYNC_DAYS_BACK = 7;
const SYNC_DAYS_AHEAD = 30;
/** Rows per insert, well below SQLite's limit on bound values. */
const INSERT_CHUNK = 100;

/** Replaces the cached events with what the feed holds now. Links to meeting notes are kept. */
export async function syncCalendar() {
  const url = await getIcsUrl();
  if (!url) throw new InvalidInputError("No calendar is connected yet", "calendarNotConfigured");
  const text = await fetchIcs(url);
  const today = todayLocal();
  const events = parseIcs(
    text,
    new Date(dayStartsAt(addDays(today, -SYNC_DAYS_BACK))),
    new Date(dayEndsAt(addDays(today, SYNC_DAYS_AHEAD))),
  );

  const syncedAt = new Date().toISOString();
  const db = await getOwnerDb();
  const upserts = Array.from({ length: Math.ceil(events.length / INSERT_CHUNK) }, (_, index) =>
    db
      .insert(calendarEvents)
      .values(
        events
          .slice(index * INSERT_CHUNK, (index + 1) * INSERT_CHUNK)
          .map((event) => ({ ...event, provider: PROVIDER, syncedAt }) as const),
      )
      .onConflictDoUpdate({
        target: [calendarEvents.provider, calendarEvents.externalId],
        set: {
          title: sql`excluded.title`,
          startsAt: sql`excluded.startsAt`,
          endsAt: sql`excluded.endsAt`,
          isAllDay: sql`excluded.isAllDay`,
          location: sql`excluded.location`,
          joinUrl: sql`excluded.joinUrl`,
          organizer: sql`excluded.organizer`,
          syncedAt: sql`excluded.syncedAt`,
        },
      }),
  );
  await db.batch([
    db
      .insert(settings)
      .values({ tenantId: OWNER_TENANT, key: ICS_SYNCED_KEY, value: syncedAt })
      .onConflictDoUpdate({ target: [settings.tenantId, settings.key], set: { value: sql`excluded.value` } }),
    ...upserts,
    // Whatever this run did not write has left the feed or the window.
    db.delete(calendarEvents).where(and(eq(calendarEvents.provider, PROVIDER), ne(calendarEvents.syncedAt, syncedAt))),
  ]);
  return { events: events.length, syncedAt };
}

type EventRow = typeof calendarEvents.$inferSelect;

/** The days of [from, to] an event is on, in the reader's time zone. */
function datesOf({ startsAt, endsAt, isAllDay }: EventRow, from: string, to: string): string[] {
  const first = isAllDay ? startsAt : toDateInTimeZone(new Date(startsAt));
  // An event that ends at midnight is not on the day that midnight starts.
  const last = isAllDay
    ? addDays(endsAt, -1)
    : toDateInTimeZone(new Date(Math.max(Date.parse(endsAt) - 1, Date.parse(startsAt))));
  const dates: string[] = [];
  for (let date = first > from ? first : from; date <= last && date <= to; date = addDays(date, 1)) dates.push(date);
  return dates;
}

/** Events on any day from `from` to `to`, all-day ones first, then by start. */
export async function listCalendarEvents(from: string, to: string) {
  const db = await getOwnerDb();
  const startIso = localDayRangeUtc(from).startIso;
  const endIso = localDayRangeUtc(to).endIso;
  const { isAllDay, startsAt, endsAt } = calendarEvents;
  const rows = await db
    .select()
    .from(calendarEvents)
    .where(
      or(
        and(eq(isAllDay, true), lte(startsAt, to), gt(endsAt, from)),
        and(eq(isAllDay, false), lt(startsAt, endIso), or(gt(endsAt, startIso), gte(startsAt, startIso))),
      ),
    )
    .orderBy(sql`${isAllDay} DESC`, asc(startsAt), asc(calendarEvents.id))
    .all();
  return rows.map(({ externalId: _externalId, provider: _provider, syncedAt: _syncedAt, ...row }) => ({
    ...row,
    dates: datesOf({ ...row, externalId: _externalId, provider: _provider, syncedAt: _syncedAt }, from, to),
  }));
}
export type CalendarEventView = Awaited<ReturnType<typeof listCalendarEvents>>[number];

/** Null when no calendar is connected, so that screens can leave the schedule out. */
export async function listConnectedEvents(from: string, to: string): Promise<CalendarEventView[] | null> {
  return (await getIcsUrl()) ? listCalendarEvents(from, to) : null;
}

/** Returns the note of a meeting, creating and linking it the first time. */
export async function createMeetingNote(eventId: string): Promise<{ pageId: string }> {
  const db = await getOwnerDb();
  const event = found(await db.select().from(calendarEvents).where(eq(calendarEvents.id, eventId)).get(), "Event");
  if (event.linkedPageId) return { pageId: event.linkedPageId };

  const { language } = await getSettings();
  const timeZone = getActiveTimeZone();
  const day = event.isAllDay
    ? formatDate(language, new Date(`${event.startsAt}T12:00:00Z`), { dateStyle: "full", timeZone: "UTC" })
    : formatDate(language, event.startsAt, { dateStyle: "full", timeZone });
  const time = (iso: string) => formatDate(language, iso, { timeStyle: "short", timeZone });
  const lines = [
    event.isAllDay ? day : `${day}, ${time(event.startsAt)} – ${time(event.endsAt)}`,
    event.location,
    event.organizer,
    event.joinUrl,
  ];
  const page = await createPage({
    title: event.title ? `${event.title} – ${day}` : day,
    content: lines.filter(Boolean).join("\n\n"),
  });
  await db.update(calendarEvents).set({ linkedPageId: page.id }).where(eq(calendarEvents.id, eventId)).run();
  return { pageId: page.id };
}
