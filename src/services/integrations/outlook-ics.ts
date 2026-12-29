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

function toFeedEvent(event: ICAL.Event, externalId: string, start: ICAL.Time, end: ICAL.Time): FeedEvent {
  const isAllDay = start.isDate;
  let endsAt = isAllDay ? isoDay(end) : end.toJSDate().toISOString();
  const startsAt = isAllDay ? isoDay(start) : start.toJSDate().toISOString();
  if (isAllDay && endsAt <= startsAt) {
    const nextDay = start.clone();
    nextDay.adjust(1, 0, 0, 0);
    endsAt = isoDay(nextDay);
  }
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

/**
 * Reads the events that touch [from, to). Repeating meetings are expanded, and a moved or
 * cancelled occurrence replaces the one its series would have produced.
 */
export function parseIcs(text: string, from: Date, to: Date): FeedEvent[] {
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

  const found = new Map<string, FeedEvent>();
  const add = (event: ICAL.Event, externalId: string, start: ICAL.Time, end: ICAL.Time) => {
    if (isCancelled(event) || found.size >= MAX_EVENTS) return;
    const startMs = start.toJSDate().getTime();
    if (startMs < to.getTime() && Math.max(end.toJSDate().getTime(), startMs + 1) > from.getTime()) {
      found.set(externalId, toFeedEvent(event, externalId, start, end));
    }
  };

  const events = vevents.map((component) => new ICAL.Event(component)).filter((event) => event.startDate);
  const overridden = new Set<string>();
  const occurrenceId = (uid: string, time: ICAL.Time) => `${uid}|${time.toUnixTime()}`;
  for (const event of events) {
    if (!event.recurrenceId) continue;
    const id = occurrenceId(event.uid, event.recurrenceId);
    overridden.add(id);
    add(event, id, event.startDate, event.endDate);
  }

  for (const event of events) {
    if (event.recurrenceId) continue;
    if (!event.isRecurring()) {
      add(event, event.uid, event.startDate, event.endDate);
      continue;
    }
    if (isCancelled(event)) continue;
    const iterator = event.iterator();
    const length = event.duration;
    for (let step = 0; step < MAX_STEPS_PER_SERIES; step += 1) {
      const start = iterator.next();
      if (!start || start.toJSDate() >= to) break;
      const id = occurrenceId(event.uid, start);
      if (overridden.has(id)) continue;
      const end = start.clone();
      end.addDuration(length);
      add(event, id, start, end);
    }
  }
  return [...found.values()];
}
