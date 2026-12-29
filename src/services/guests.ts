import { and, eq, inArray, ne, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import { isMissingValue } from "@/db/errors";
import { sampleContent } from "@/db/sample";
import {
  OWNER_TENANT,
  focusSessions,
  habitLogs,
  habits,
  inboxItems,
  journalEntries,
  pages,
  projects,
  settings,
  tags,
  tasks,
  tenants,
} from "@/db/schema";
import type { Language } from "@/i18n/languages";
import { MAX_ACTIVE_GUESTS, MAX_GUESTS_PER_ADDRESS } from "@/lib/limits";
import { GuestEndedError, GuestLimitError } from "./errors";
import { isActiveGuest, isEndedGuest } from "./guest-lifetime";

/** Children come before the tables they link to. */
const GUEST_TABLES = [habitLogs, habits, focusSessions, inboxItems, tasks, pages, projects, tags, journalEntries, settings];

/** Deletes guests with all their rows. Rows are deleted by name, so this does not depend on foreign keys being on. */
async function deleteGuests(which: SQL | undefined): Promise<void> {
  const db = await getDb();
  const guests = and(ne(tenants.id, OWNER_TENANT), which);
  const ids = db.select({ id: tenants.id }).from(tenants).where(guests);
  const [first, ...rest] = GUEST_TABLES.map((table) => db.delete(table).where(inArray(table.tenantId, ids)));
  await db.batch([first, ...rest, db.delete(tenants).where(guests)]);
}

export const deleteGuest = (id: string) => deleteGuests(eq(tenants.id, id));
export const purgeEndedGuests = () => deleteGuests(isEndedGuest());

/**
 * Starts a guest with sample data and returns its id. Without a known address only the total limit applies.
 * Without a language the guest starts in the default one.
 */
export async function createGuest(ipHash: string | null, language?: Language): Promise<string> {
  await purgeEndedGuests();
  const db = await getDb();
  const active = (which?: SQL) => sql`(SELECT count(*) FROM ${tenants} WHERE ${and(isActiveGuest(), which)})`;
  const hasRoom = and(
    sql`${active()} < ${MAX_ACTIVE_GUESTS}`,
    ipHash === null ? undefined : sql`${active(eq(tenants.ipHash, ipHash))} < ${MAX_GUESTS_PER_ADDRESS}`,
  );
  const id = crypto.randomUUID();
  try {
    // Checked inside the insert, like insertOwn does, so visitors who arrive together cannot pass the limits.
    const idWithRoom = sql<string>`CASE WHEN ${hasRoom} THEN ${id} END`;
    const savedLanguage = language
      ? [db.insert(settings).values({ tenantId: id, key: "language", value: JSON.stringify(language) })]
      : [];
    await db.batch([
      db.insert(tenants).values({ id: idWithRoom, ipHash }),
      ...sampleContent(db, id),
      ...savedLanguage,
    ]);
  } catch (error) {
    if (isMissingValue(error, "tenants.id")) throw new GuestLimitError();
    throw error;
  }
  return id;
}

export async function isGuestActive(id: string): Promise<boolean> {
  const db = await getDb();
  return Boolean(await db.select({ id: tenants.id }).from(tenants).where(isActiveGuest(id)).get());
}

/** Called while a guest's tab is open. */
export async function keepGuest(id: string): Promise<void> {
  const db = await getDb();
  const kept = await db
    .update(tenants)
    .set({ lastSeenAt: new Date().toISOString(), closedAt: null })
    .where(isActiveGuest(id))
    .returning({ id: tenants.id })
    .get();
  if (!kept) throw new GuestEndedError();
}

/** Called when a guest's tab closes or refreshes. */
export async function markGuestClosed(id: string): Promise<void> {
  const db = await getDb();
  await db.update(tenants).set({ closedAt: new Date().toISOString() }).where(isActiveGuest(id)).run();
}
