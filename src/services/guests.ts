import { and, count, eq, inArray, ne, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import { sampleContent } from "@/db/sample";
import {
  OWNER_TENANT,
  habitLogs,
  habits,
  journalEntries,
  pages,
  projects,
  settings,
  tags,
  tasks,
  tenants,
} from "@/db/schema";
import { MAX_ACTIVE_GUESTS, MAX_GUESTS_PER_ADDRESS } from "@/lib/limits";
import { GuestEndedError, GuestLimitError } from "./errors";
import { isActiveGuest, isEndedGuest } from "./guest-lifetime";

/** Children come before the tables they link to. */
const GUEST_TABLES = [habitLogs, habits, tasks, pages, projects, tags, journalEntries, settings];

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

/** Starts a guest with sample data and returns its id. */
export async function createGuest(ipHash: string): Promise<string> {
  await purgeEndedGuests();
  const db = await getDb();
  const countActive = async (which?: SQL) =>
    (await db.select({ value: count() }).from(tenants).where(and(isActiveGuest(), which)).get())?.value ?? 0;
  if ((await countActive(eq(tenants.ipHash, ipHash))) >= MAX_GUESTS_PER_ADDRESS || (await countActive()) >= MAX_ACTIVE_GUESTS) {
    throw new GuestLimitError();
  }
  const id = crypto.randomUUID();
  await db.batch([db.insert(tenants).values({ id, ipHash }), ...sampleContent(db, id)]);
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
