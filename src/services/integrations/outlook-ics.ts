import ICAL from "ical.js";
import { InvalidInputError } from "@/services/errors";
import { assertIcsUrl } from "./config";

const TIMEOUT_MS = 10_000;
const MAX_BYTES = 5_000_000;
const MAX_REDIRECTS = 3;
/** Bounds a series that repeats very often or started long ago. */
const MAX_STEPS_PER_SERIES = 10_000;
const MAX_EVENTS = 2_000;
const MAX_TEXT = 500;
const TEAMS_LINK = /https:\/\/teams\.(?:microsoft|live)\.com\/[^\s<>"'\\)\]]+/;

export type FeedEvent = {
  externalId: string;
  title: string;
  /** UTC instant, or YYYY-MM-DD for an all-day event. */
  startsAt: string;
  /** Like startsAt. For an all-day event it is the first day after it. */
  endsAt: string;
  isAllDay: boolean;
  location: string | null;
  joinUrl: string | null;
  organizer: string | null;
};

const fetchFailed = () => new InvalidInputError("Could not download the calendar", "calendarFetchFailed");
const tooLarge = () => new InvalidInputError("The calendar is too large", "calendarTooLarge");

async function readLimited(response: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for await (const chunk of response.body ?? []) {
    bytes += chunk.byteLength;
    if (bytes > MAX_BYTES) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Redirects are followed by hand, so each address is checked. Errors never carry the link, which is a secret. */
export async function fetchIcs(address: string): Promise<string> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = assertIcsUrl(address);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const response = await fetch(url, { redirect: "manual", signal, cache: "no-store" });
      const next = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
      if (next) {
        url = assertIcsUrl(new URL(next, url).href);
        continue;
      }
      if (!response.ok) throw fetchFailed();
      return await readLimited(response);
    }
    throw fetchFailed();
  } catch (error) {
    throw error instanceof InvalidInputError ? error : fetchFailed();
  }
}

const clean = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim().slice(0, MAX_TEXT) : null);

const isoDay = (time: ICAL.Time) => time.toString().slice(0, 10);

function allDayRange(start: ICAL.Time, end: ICAL.Time): { startsAt: string; endsAt: string } {
  const startsAt = isoDay(start);
  let endsAt = isoDay(end);
  if (endsAt <= startsAt) {
    const nextDay = start.clone();
    nextDay.adjust(1, 0, 0, 0);
    endsAt = isoDay(nextDay);
  }
  return { startsAt, endsAt };
}

function toFeedEvent(event: ICAL.Event, externalId: string, start: ICAL.Time, end: ICAL.Time): FeedEvent {
  const isAllDay = start.isDate;
  const { startsAt, endsAt } = isAllDay
    ? allDayRange(start, end)
    : { startsAt: start.toJSDate().toISOString(), endsAt: end.toJSDate().toISOString() };
  const text = [
    event.component.getFirstPropertyValue("x-microsoft-skypeteamsmeetingurl"),
    event.location,
    event.description,
  ].join("\n");
  const organizer = event.component.getFirstProperty("organizer");
  return {
    externalId,
    title: clean(event.summary) ?? "",
    startsAt,
    endsAt,
    isAllDay,
    location: clean(event.location),
    joinUrl: TEAMS_LINK.exec(text)?.[0] ?? null,
    organizer: clean(organizer?.getFirstParameter("cn")),
  };
}

const isCancelled = (event: ICAL.Event) =>
  String(event.component.getFirstPropertyValue("status")).toUpperCase() === "CANCELLED";

function eventUid(event: ICAL.Event): string | null {
  return typeof event.uid === "string" && event.uid.trim() ? event.uid.trim() : null;
}

function safeEndDate(event: ICAL.Event): ICAL.Time {
  try {
    return event.endDate ?? event.startDate;
  } catch {
    return event.startDate;
  }
}

export type ParseDayRange = { fromDay: string; toDay: string };

/**
 * Reads the events that touch [from, to). Repeating meetings are expanded, and a moved or
 * cancelled occurrence replaces the one its series would have produced.
 */
export function parseIcs(text: string, from: Date, to: Date, dayRange?: ParseDayRange): FeedEvent[] {
  let vevents: ICAL.Component[];
  // The registry is shared, but nothing below waits, so feeds cannot mix.
  ICAL.TimezoneService.reset();
  try {
    const root = new ICAL.Component(ICAL.parse(text));
    if (root.name !== "vcalendar") throw new Error("not a calendar");
    // Outlook names zones its own way ("Egypt Standard Time") and describes them in the file.
    for (const zone of root.getAllSubcomponents("vtimezone")) ICAL.TimezoneService.register(new ICAL.Timezone(zone));
    vevents = root.getAllSubcomponents("vevent");
  } catch {
    throw new InvalidInputError("The link did not return a calendar", "calendarFeedInvalid");
  }

  const fromDay = dayRange?.fromDay ?? from.toISOString().slice(0, 10);
  const toDay = dayRange?.toDay ?? new Date(Math.max(to.getTime() - 1, from.getTime())).toISOString().slice(0, 10);

  const found = new Map<string, FeedEvent>();
  const add = (event: ICAL.Event, externalId: string, start: ICAL.Time, end: ICAL.Time) => {
    if (isCancelled(event) || found.size >= MAX_EVENTS) return;
    if (start.isDate) {
      const { startsAt, endsAt } = allDayRange(start, end);
      if (startsAt <= toDay && endsAt > fromDay) {
        found.set(externalId, toFeedEvent(event, externalId, start, end));
      }
      return;
    }
    const startMs = start.toJSDate().getTime();
    const endMs = end.toJSDate().getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return;
    if (startMs < to.getTime() && Math.max(endMs, startMs + 1) > from.getTime()) {
      found.set(externalId, toFeedEvent(event, externalId, start, end));
    }
  };

  const events: ICAL.Event[] = [];
  for (const component of vevents) {
    try {
      const event = new ICAL.Event(component);
      if (event.startDate && eventUid(event)) events.push(event);
    } catch {
      // Skip individual malformed events instead of failing the whole calendar sync.
    }
  }

  const overridden = new Set<string>();
  const occurrenceId = (uid: string, time: ICAL.Time) =>
    time.isDate ? `${uid}|${isoDay(time)}` : `${uid}|${time.toUnixTime()}`;
  for (const event of events) {
    try {
      const uid = eventUid(event);
      if (!uid || !event.recurrenceId) continue;
      const id = occurrenceId(uid, event.recurrenceId);
      overridden.add(id);
      add(event, id, event.startDate, safeEndDate(event));
    } catch {
      // Skip malformed override.
    }
  }

  for (const event of events) {
    try {
      const uid = eventUid(event);
      if (!uid || event.recurrenceId) continue;
      if (!event.isRecurring()) {
        add(event, uid, event.startDate, safeEndDate(event));
        continue;
      }
      if (isCancelled(event)) continue;
      const iterator = event.iterator();
      const length = event.duration;
      for (let step = 0; step < MAX_STEPS_PER_SERIES; step += 1) {
        const start = iterator.next();
        if (!start) break;
        if (start.isDate ? isoDay(start) > toDay : start.toJSDate() >= to) break;
        const id = occurrenceId(uid, start);
        if (overridden.has(id)) continue;
        const end = start.clone();
        end.addDuration(length);
        add(event, id, start, end);
      }
    } catch {
      // Skip malformed series instead of failing the whole calendar sync.
    }
  }
  return [...found.values()];
}
