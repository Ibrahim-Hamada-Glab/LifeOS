import { and, eq, inArray, sql } from "drizzle-orm";
import { calendarEvents, OWNER_TENANT, settings } from "@/db/schema";
import { InvalidInputError } from "@/services/errors";
import { getOwnerDb } from "@/services/scope";

/** Keys under this prefix hold secrets: never exported in a backup, and kept on import. */
export const INTEGRATION_PREFIX = "integration.";
export const ICS_URL_KEY = `${INTEGRATION_PREFIX}outlookIcsUrl`;
export const ICS_SYNCED_KEY = `${INTEGRATION_PREFIX}outlookSyncedAt`;
export const ADO_KEYS = {
  orgUrl: `${INTEGRATION_PREFIX}adoOrgUrl`,
  project: `${INTEGRATION_PREFIX}adoProject`,
  pat: `${INTEGRATION_PREFIX}adoPat`,
  targetProjectId: `${INTEGRATION_PREFIX}adoTargetProjectId`,
  syncedAt: `${INTEGRATION_PREFIX}adoSyncedAt`,
} as const;
const ALL_KEYS = [ICS_URL_KEY, ICS_SYNCED_KEY, ...Object.values(ADO_KEYS)];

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

const AZURE_HOST = "dev.azure.com";
/** The older address of an organization, such as https://contoso.visualstudio.com. */
const LEGACY_AZURE_HOST = /^([a-z0-9][a-z0-9-]*)\.visualstudio\.com$/;
const ORG_NAME = /^[a-z0-9][a-z0-9-]*$/i;

/**
 * Only Azure DevOps itself is ever sent the token. Returns the normalized address and the organization,
 * which is the same whichever of the two address forms was used.
 */
export function assertAzureOrgUrl(value: string): { orgUrl: string; organization: string } {
  const text = value.trim();
  const url = URL.canParse(text) ? new URL(text) : null;
  if (url && url.protocol === "https:" && !url.port && !url.username && !url.password && !url.search && !url.hash) {
    const path = url.pathname.replace(/\/+$/, "");
    const name = path.slice(1);
    if (url.hostname === AZURE_HOST && ORG_NAME.test(name)) {
      return { orgUrl: `${url.origin}/${name}`, organization: name.toLowerCase() };
    }
    const legacy = LEGACY_AZURE_HOST.exec(url.hostname);
    if (legacy && !path) return { orgUrl: url.origin, organization: legacy[1] };
  }
  throw new InvalidInputError(
    "Use an organization address such as https://dev.azure.com/your-organization",
    "adoUrlInvalid",
  );
}

/** Ensures each sync gets a strictly newer stamp, even for back-to-back syncs in the same millisecond. */
export function nextSyncedAt(previousSyncedAt: string | null): string {
  const nowMs = Date.now();
  const prevMs = previousSyncedAt ? Date.parse(previousSyncedAt) : NaN;
  const nextMs = Number.isFinite(prevMs) && prevMs >= nowMs ? prevMs + 1 : nowMs;
  return new Date(nextMs).toISOString();
}

async function readValues() {
  const db = await getOwnerDb();
  const rows = await db
    .select()
    .from(settings)
    .where(and(eq(settings.tenantId, OWNER_TENANT), inArray(settings.key, ALL_KEYS)))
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

export type AzureDevOpsConfig = { orgUrl: string; project: string; pat: string; targetProjectId: string | null };

export async function getAzureDevOpsConfig(): Promise<{ config: AzureDevOpsConfig | null; lastSyncedAt: string | null }> {
  const values = await readValues();
  const orgUrl = values.get(ADO_KEYS.orgUrl);
  const project = values.get(ADO_KEYS.project);
  const pat = values.get(ADO_KEYS.pat);
  return {
    config:
      orgUrl && project && pat
        ? { orgUrl, project, pat, targetProjectId: values.get(ADO_KEYS.targetProjectId) ?? null }
        : null,
    lastSyncedAt: values.get(ADO_KEYS.syncedAt) ?? null,
  };
}

/** Forgets the connection. Synced tasks and their links stay, so connecting again adds no copies. */
export async function disconnectAzureDevOps() {
  const db = await getOwnerDb();
  await db
    .delete(settings)
    .where(and(eq(settings.tenantId, OWNER_TENANT), inArray(settings.key, Object.values(ADO_KEYS))));
}

const HINT_CHARS = 8;
const PAT_HINT_CHARS = 4;

/** What the browser may know. The link itself gives anyone read access to the calendar. */
export async function getPublicIntegrationSettings() {
  const values = await readValues();
  const url = values.get(ICS_URL_KEY);
  const pat = values.get(ADO_KEYS.pat);
  return {
    azureDevOps: {
      configured: pat !== undefined,
      orgUrl: values.get(ADO_KEYS.orgUrl) ?? null,
      project: values.get(ADO_KEYS.project) ?? null,
      targetProjectId: values.get(ADO_KEYS.targetProjectId) ?? null,
      hint: pat ? `…${pat.slice(-PAT_HINT_CHARS)}` : null,
      lastSyncedAt: values.get(ADO_KEYS.syncedAt) ?? null,
    },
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
