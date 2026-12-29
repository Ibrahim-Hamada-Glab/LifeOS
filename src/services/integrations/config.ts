import { and, eq, inArray, sql } from "drizzle-orm";
import { calendarEvents, OWNER_TENANT, settings } from "@/db/schema";
import { InvalidInputError } from "@/services/errors";
import { getOwnerDb } from "@/services/scope";

/** Keys under this prefix hold secrets: never exported in a backup, and kept on import. */
export const INTEGRATION_PREFIX = "integration.";
export const ICS_URL_KEY = `${INTEGRATION_PREFIX}outlookIcsUrl`;
export const ICS_SYNCED_KEY = `${INTEGRATION_PREFIX}outlookSyncedAt`;

/** Published Outlook calendars live only here, so no other address is ever requested. */
const ICS_HOSTS = new Set(["outlook.office365.com", "outlook.office.com", "outlook.live.com"]);

export function assertIcsUrl(value: string): URL {
  // Outlook also offers the same address with the webcal scheme.
  const text = value.trim().replace(/^webcal:/i, "https:");
  const url = URL.canParse(text) ? new URL(text) : null;
  if (!url || url.protocol !== "https:" || !ICS_HOSTS.has(url.hostname) || url.port || url.username || url.password) {
    throw new InvalidInputError("Use the ICS link of a calendar published from Outlook", "calendarUrlInvalid");
  }
  return url;
}

async function readValues() {
  const db = await getOwnerDb();
  const rows = await db
    .select()
    .from(settings)
    .where(and(eq(settings.tenantId, OWNER_TENANT), inArray(settings.key, [ICS_URL_KEY, ICS_SYNCED_KEY])))
    .all();
  return new Map(rows.map((row) => [row.key, row.value]));
}

export async function getIcsConfig(): Promise<{ url: string | null; lastSyncedAt: string | null }> {
  const values = await readValues();
  return {
    url: values.get(ICS_URL_KEY) ?? null,
    lastSyncedAt: values.get(ICS_SYNCED_KEY) ?? null,
  };
}

export async function getIcsUrl(): Promise<string | null> {
  return (await getIcsConfig()).url;
}

const HINT_CHARS = 8;

/** What the browser may know. The link itself gives anyone read access to the calendar. */
export async function getPublicIntegrationSettings() {
  const values = await readValues();
  const url = values.get(ICS_URL_KEY);
  return {
    outlook: {
      configured: url !== undefined,
      hint: url ? `${new URL(url).hostname}/…${url.slice(-HINT_CHARS)}` : null,
      lastSyncedAt: values.get(ICS_SYNCED_KEY) ?? null,
    },
  };
}
export type PublicIntegrationSettings = Awaited<ReturnType<typeof getPublicIntegrationSettings>>;

/** Saves or removes the link. Events of the previous calendar are dropped with it. */
export async function setIcsUrl(value: string | null) {
  const url = value === null ? null : assertIcsUrl(value).href;
  if (url === (await getIcsUrl())) return;
  const db = await getOwnerDb();
  const forget = db
    .delete(settings)
    .where(and(eq(settings.tenantId, OWNER_TENANT), inArray(settings.key, [ICS_URL_KEY, ICS_SYNCED_KEY])));
  const dropEvents = db.delete(calendarEvents);
  if (url === null) {
    await db.batch([forget, dropEvents]);
    return;
  }
  await db.batch([
    forget,
    dropEvents,
    db
      .insert(settings)
      .values({ tenantId: OWNER_TENANT, key: ICS_URL_KEY, value: url })
      .onConflictDoUpdate({ target: [settings.tenantId, settings.key], set: { value: sql`excluded.value` } }),
  ]);
}
