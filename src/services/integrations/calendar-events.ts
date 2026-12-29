import { and, asc, eq, gt, gte, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { calendarEvents, OWNER_TENANT, pages, settings } from "@/db/schema";
import { formatDate } from "@/i18n/format";
import { addDays, dayEndsAt, dayStartsAt, getActiveTimeZone, localDayRangeUtc, toDateInTimeZone, todayLocal } from "@/lib/date";
import { MAX_TITLE } from "@/lib/limits";
import { found, InvalidInputError } from "@/services/errors";
import { getOwnerDb } from "@/services/scope";
import { getSettings } from "@/services/settings";
import { assertIcsUrl, getIcsConfig, getIcsUrl, ICS_SYNCED_KEY, ICS_URL_KEY } from "./config";
import { fetchIcs, parseIcs, type FeedEvent } from "./outlook-ics";

const PROVIDER = "outlook_ics";
const SYNC_DAYS_BACK = 7;
const SYNC_DAYS_AHEAD = 30;
/** Caps query windows so multi-year events cannot loop over thousands of days. */
export const MAX_CALENDAR_RANGE_DAYS = 400;
/** Rows per insert, well below SQLite's limit on bound values. */
const INSERT_CHUNK = 100;

function parseWindow(text: string): FeedEvent[] {
  const today = todayLocal();
  const fromDay = addDays(today, -SYNC_DAYS_BACK);
  const toDay = addDays(today, SYNC_DAYS_AHEAD);
  return parseIcs(text, new Date(dayStartsAt(fromDay)), new Date(dayEndsAt(toDay)), { fromDay, toDay });
}

function buildUpserts(db: Awaited<ReturnType<typeof getOwnerDb>>, events: FeedEvent[], syncedAt: string) {
  return Array.from({ length: Math.ceil(events.length / INSERT_CHUNK) }, (_, index) =>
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
}

/** Ensures each sync gets a strictly newer stamp so back-to-back syncs in the same millisecond still prune removed rows. */
function nextSyncedAt(previousSyncedAt: string | null): string {
  const nowMs = Date.now();
  const prevMs = previousSyncedAt ? Date.parse(previousSyncedAt) : NaN;
  const nextMs = Number.isFinite(prevMs) && prevMs >= nowMs ? prevMs + 1 : nowMs;
  return new Date(nextMs).toISOString();
}

/** Replaces the cached events with what the feed holds now. Links to meeting notes are kept. */
export async function syncCalendar() {
  const { url, lastSyncedAt } = await getIcsConfig();
  if (!url) throw new InvalidInputError("No calendar is connected yet", "calendarNotConfigured");
  const text = await fetchIcs(url);
  const events = parseWindow(text);

  const syncedAt = nextSyncedAt(lastSyncedAt);
  const db = await getOwnerDb();
  const upserts = buildUpserts(db, events, syncedAt);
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

/**
 * Verifies and parses a new calendar URL before committing it.
 * If downloading or parsing fails, any existing connected calendar stays untouched.
 */
export async function connectAndSyncCalendar(rawUrl: string) {
  const url = assertIcsUrl(rawUrl).href;
  const { url: previousUrl, lastSyncedAt } = await getIcsConfig();
  const text = await fetchIcs(url);
  const events = parseWindow(text);

  const syncedAt = nextSyncedAt(lastSyncedAt);
  const db = await getOwnerDb();
  const isDifferentCalendar = previousUrl !== null && previousUrl !== url;
  const upserts = buildUpserts(db, events, syncedAt);
  await db.batch([
    db
      .insert(settings)
      .values({ tenantId: OWNER_TENANT, key: ICS_URL_KEY, value: url })
      .onConflictDoUpdate({ target: [settings.tenantId, settings.key], set: { value: sql`excluded.value` } }),
    db
      .insert(settings)
      .values({ tenantId: OWNER_TENANT, key: ICS_SYNCED_KEY, value: syncedAt })
      .onConflictDoUpdate({ target: [settings.tenantId, settings.key], set: { value: sql`excluded.value` } }),
    ...(isDifferentCalendar ? [db.delete(calendarEvents).where(eq(calendarEvents.provider, PROVIDER))] : []),
    ...upserts,
    ...(isDifferentCalendar
      ? []
      : [db.delete(calendarEvents).where(and(eq(calendarEvents.provider, PROVIDER), ne(calendarEvents.syncedAt, syncedAt)))]),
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
  if (from > to || addDays(from, MAX_CALENDAR_RANGE_DAYS) < to) {
    throw new InvalidInputError(
      `Calendar range must be between 1 and ${MAX_CALENDAR_RANGE_DAYS} days`,
      "calendarRangeInvalid",
      { maxDays: MAX_CALENDAR_RANGE_DAYS },
    );
  }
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

function meetingNoteTitle(eventTitle: string, day: string): string {
  const trimmed = eventTitle.trim();
  if (!trimmed) return day.slice(0, MAX_TITLE);
  const suffix = ` – ${day}`;
  if (trimmed.length + suffix.length <= MAX_TITLE) return `${trimmed}${suffix}`;
  const budget = MAX_TITLE - suffix.length;
  return budget >= 1 ? `${trimmed.slice(0, budget).trimEnd()}${suffix}` : trimmed.slice(0, MAX_TITLE);
}

/** Returns the note of a meeting, creating and linking it atomically the first time. */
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
  const title = meetingNoteTitle(event.title, day);
  const content = lines.filter(Boolean).join("\n\n");
  const candidateId = crypto.randomUUID();
  const now = new Date().toISOString();

  // Single atomic transaction: only inserts a page if the event is still unlinked, preventing duplicate orphan notes.
  const [, , linkedRows] = await db.batch([
    db.run(sql`
      INSERT INTO ${pages} (id, tenantId, title, content, tagsJson, isFavorite, createdAt, updatedAt)
      SELECT ${candidateId}, ${OWNER_TENANT}, ${title}, ${content}, '[]', 0, ${now}, ${now}
      WHERE EXISTS (SELECT 1 FROM ${calendarEvents} WHERE id = ${eventId} AND linkedPageId IS NULL)
    `),
    db
      .update(calendarEvents)
      .set({ linkedPageId: candidateId })
      .where(and(eq(calendarEvents.id, eventId), isNull(calendarEvents.linkedPageId))),
    db.select({ linkedPageId: calendarEvents.linkedPageId }).from(calendarEvents).where(eq(calendarEvents.id, eventId)),
  ]);
  const linked = found(linkedRows[0], "Event");
  return { pageId: found(linked.linkedPageId ?? undefined, "Page") };
}
