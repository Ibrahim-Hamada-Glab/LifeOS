import { randomBytes } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { calendarEvents, OWNER_TENANT, pullRequests, settings } from "@/db/schema";
import { EMPTY_ADO_STATE_MAP } from "@/lib/ado-states";
import { InvalidInputError } from "@/services/errors";
import { getOwnerDb } from "@/services/scope";
import {
  parseStoredExcludedStates,
  parseStoredKnownStates,
  parseStoredStateMap,
  type AdoKnownStates,
  type AdoStateMap,
} from "./ado-states";

/** Keys under this prefix hold secrets: never exported in a backup, and kept on import. */
export const INTEGRATION_PREFIX = "integration.";
export const ICS_URL_KEY = `${INTEGRATION_PREFIX}outlookIcsUrl`;
export const ICS_SYNCED_KEY = `${INTEGRATION_PREFIX}outlookSyncedAt`;
export const ADO_CONNECTION_KEYS = {
  /** The organization that was last connected. The address in use comes from the server's environment. */
  orgUrl: `${INTEGRATION_PREFIX}adoOrgUrl`,
  project: `${INTEGRATION_PREFIX}adoProject`,
  targetProjectId: `${INTEGRATION_PREFIX}adoTargetProjectId`,
  syncedAt: `${INTEGRATION_PREFIX}adoSyncedAt`,
  /** "denied" or "error" when the last sync could not read pull requests. Absent when it could. */
  prAccess: `${INTEGRATION_PREFIX}adoPrAccess`,
  refreshClaim: `${INTEGRATION_PREFIX}adoRefreshClaim`,
  knownStates: `${INTEGRATION_PREFIX}adoKnownStates`,
  writeBackEnabled: `${INTEGRATION_PREFIX}adoWriteBackEnabled`,
} as const;
/** Where the token was kept before it moved to the server's environment. Never read, only deleted. */
export const ADO_LEGACY_PAT_KEY = `${INTEGRATION_PREFIX}adoPat`;
export const ADO_PREFERENCE_KEYS = {
  stateMap: `${INTEGRATION_PREFIX}adoStateMap`,
  excludedStates: `${INTEGRATION_PREFIX}adoExcludedStates`,
} as const;
export const ADO_KEYS = { ...ADO_CONNECTION_KEYS, ...ADO_PREFERENCE_KEYS } as const;
export const WEBHOOK_SECRET_KEY = `${INTEGRATION_PREFIX}webhookSecret`;
export const TEAMS_KEYS = {
  webhookUrl: `${INTEGRATION_PREFIX}teamsWebhookUrl`,
  briefingEnabled: `${INTEGRATION_PREFIX}teamsBriefingEnabled`,
} as const;
const ALL_KEYS = [ICS_URL_KEY, ICS_SYNCED_KEY, ...Object.values(ADO_KEYS), WEBHOOK_SECRET_KEY, ...Object.values(TEAMS_KEYS)];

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

/** Personal access tokens are printable ASCII. Anything else could end up inside a header error. */
const PAT_FORMAT = /^[\x21-\x7e]{10,500}$/;

type AzureServer = { orgUrl: string; organization: string; pat: string };

/**
 * The token and the organization it belongs to. Both come only from the server's environment,
 * so no request can read the token or send it to another organization.
 */
export function getAzureServer(): AzureServer {
  const pat = process.env.AZURE_DEVOPS_PAT?.trim();
  const address = process.env.AZURE_DEVOPS_ORG_URL?.trim();
  if (!pat || !address) {
    throw new InvalidInputError("Set AZURE_DEVOPS_PAT and AZURE_DEVOPS_ORG_URL on the server", "adoServerMissing");
  }
  if (!PAT_FORMAT.test(pat)) {
    throw new InvalidInputError("AZURE_DEVOPS_PAT is not a personal access token", "adoTokenInvalid");
  }
  return { ...assertAzureOrgUrl(address), pat };
}

function readAzureServer(): { server: AzureServer | null; status: "set" | "missing" | "invalid" } {
  try {
    return { server: getAzureServer(), status: "set" };
  } catch (error) {
    if (!(error instanceof InvalidInputError)) throw error;
    return { server: null, status: error.code === "adoServerMissing" ? "missing" : "invalid" };
  }
}

/** Hosts that receive a Teams Workflows (Power Automate / Logic Apps) or Teams webhook request. */
const TEAMS_HOST_SUFFIXES = [".logic.azure.com", ".environment.api.powerplatform.com", ".webhook.office.com"];

/** Only Microsoft's webhook services are ever sent the briefing. */
export function assertTeamsWebhookUrl(value: string): URL {
  const text = value.trim();
  const url = URL.canParse(text) ? new URL(text) : null;
  const allowed = url && TEAMS_HOST_SUFFIXES.some((suffix) => url.hostname.endsWith(suffix));
  if (!url || !allowed || url.protocol !== "https:" || url.port || url.username || url.password) {
    throw new InvalidInputError("Use the webhook URL of a Teams workflow", "teamsUrlInvalid");
  }
  return url;
}

const upsertSetting = (db: Awaited<ReturnType<typeof getOwnerDb>>, key: string, value: string) =>
  db
    .insert(settings)
    .values({ tenantId: OWNER_TENANT, key, value })
    .onConflictDoUpdate({ target: [settings.tenantId, settings.key], set: { value: sql`excluded.value` } });

const deleteSettings = (db: Awaited<ReturnType<typeof getOwnerDb>>, keys: string[]) =>
  db.delete(settings).where(and(eq(settings.tenantId, OWNER_TENANT), inArray(settings.key, keys)));

export async function getWebhookSecret(): Promise<string | null> {
  return (await readValues()).get(WEBHOOK_SECRET_KEY) ?? null;
}

const WEBHOOK_SECRET_BYTES = 32;

/** Replaces the inbound webhook secret. This is the only time it is returned. */
export async function rotateWebhookSecret(): Promise<string> {
  const db = await getOwnerDb();
  const secret = randomBytes(WEBHOOK_SECRET_BYTES).toString("base64url");
  await upsertSetting(db, WEBHOOK_SECRET_KEY, secret);
  return secret;
}

export async function revokeWebhookSecret() {
  const db = await getOwnerDb();
  await deleteSettings(db, [WEBHOOK_SECRET_KEY]);
}

export async function getTeamsConfig(): Promise<{ webhookUrl: string | null; briefingEnabled: boolean }> {
  const values = await readValues();
  return {
    webhookUrl: values.get(TEAMS_KEYS.webhookUrl) ?? null,
    briefingEnabled: values.get(TEAMS_KEYS.briefingEnabled) === "1",
  };
}

/** Saves the outbound webhook. Without a new URL, only the daily schedule changes. */
export async function saveTeamsConfig(input: { webhookUrl?: string; briefingEnabled: boolean }) {
  const webhookUrl = input.webhookUrl === undefined ? undefined : assertTeamsWebhookUrl(input.webhookUrl).href;
  const saved = await getTeamsConfig();
  if (!webhookUrl && !saved.webhookUrl) {
    throw new InvalidInputError("No Teams webhook is connected yet", "teamsNotConfigured");
  }
  const db = await getOwnerDb();
  const flag = upsertSetting(db, TEAMS_KEYS.briefingEnabled, input.briefingEnabled ? "1" : "0");
  await db.batch(webhookUrl ? [flag, upsertSetting(db, TEAMS_KEYS.webhookUrl, webhookUrl)] : [flag]);
}

export async function disconnectTeams() {
  const db = await getOwnerDb();
  await deleteSettings(db, Object.values(TEAMS_KEYS));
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

/** Connected means the server has a token, a project is saved, and it was saved for the server's organization. */
function connectionOf(values: Map<string, string>, server: AzureServer | null): AzureDevOpsConfig | null {
  const savedOrgUrl = values.get(ADO_KEYS.orgUrl);
  const project = values.get(ADO_KEYS.project);
  if (!server || !savedOrgUrl || !project) return null;
  if (assertAzureOrgUrl(savedOrgUrl).organization !== server.organization) return null;
  return {
    orgUrl: server.orgUrl,
    project,
    pat: server.pat,
    targetProjectId: values.get(ADO_KEYS.targetProjectId) ?? null,
  };
}

export async function getAzureDevOpsConfig(): Promise<{
  config: AzureDevOpsConfig | null;
  lastSyncedAt: string | null;
  writeBackEnabled: boolean;
}> {
  const values = await readValues();
  const config = connectionOf(values, readAzureServer().server);
  return {
    config,
    lastSyncedAt: values.get(ADO_KEYS.syncedAt) ?? null,
    writeBackEnabled: config !== null && values.get(ADO_CONNECTION_KEYS.writeBackEnabled) === "1",
  };
}

/** Whether Azure DevOps state write-back is turned on for the active connection. */
export async function isAzureDevOpsWriteBackEnabled(): Promise<boolean> {
  return (await getAzureDevOpsConfig()).writeBackEnabled;
}

/** Turns Azure DevOps state write-back on or off. Refused when Azure DevOps is not connected. */
export async function setAzureDevOpsWriteBackEnabled(enabled: boolean) {
  const { config } = await getAzureDevOpsConfig();
  if (!config) {
    throw new InvalidInputError("Azure DevOps is not connected yet", "adoNotConfigured");
  }
  const db = await getOwnerDb();
  await upsertSetting(db, ADO_CONNECTION_KEYS.writeBackEnabled, enabled ? "1" : "0").run();
}

/** Reads the saved state mapping, exclusions and cached state list for a given organization and project. */
export async function getAzureDevOpsStatePreferences(
  orgUrl: string,
  project: string,
): Promise<{ stateMap: AdoStateMap; excludedStates: string[]; knownStates: AdoKnownStates | null }> {
  const values = await readValues();
  const { organization } = assertAzureOrgUrl(orgUrl);
  const scope = { organization, project };
  return {
    stateMap: parseStoredStateMap(values.get(ADO_PREFERENCE_KEYS.stateMap), scope),
    excludedStates: parseStoredExcludedStates(values.get(ADO_PREFERENCE_KEYS.excludedStates), scope),
    knownStates: parseStoredKnownStates(values.get(ADO_CONNECTION_KEYS.knownStates), scope),
  };
}

/** Forgets the connection and cached states. Synced tasks, links, state mapping and the server's token stay. */
export async function disconnectAzureDevOps() {
  const db = await getOwnerDb();
  await db.batch([
    deleteSettings(db, [...Object.values(ADO_CONNECTION_KEYS), ADO_LEGACY_PAT_KEY]),
    db.delete(pullRequests),
  ]);
}

const HINT_CHARS = 8;
const SECRET_HINT_CHARS = 4;

/** What the browser may know. The link itself gives anyone read access to the calendar. */
export async function getPublicIntegrationSettings() {
  const values = await readValues();
  const prAccess = values.get(ADO_KEYS.prAccess);
  const url = values.get(ICS_URL_KEY);
  const { server, status: serverToken } = readAzureServer();
  const ado = connectionOf(values, server);
  const secret = values.get(WEBHOOK_SECRET_KEY);
  const teamsUrl = values.get(TEAMS_KEYS.webhookUrl);
  const adoScope = server && ado ? { organization: server.organization, project: ado.project } : null;
  const knownStates = adoScope ? parseStoredKnownStates(values.get(ADO_CONNECTION_KEYS.knownStates), adoScope) : null;
  return {
    webhook: {
      configured: secret !== undefined,
      hint: secret ? `…${secret.slice(-SECRET_HINT_CHARS)}` : null,
    },
    teams: {
      configured: teamsUrl !== undefined,
      // The path and query of the address are the credential.
      hint: teamsUrl ? `${new URL(teamsUrl).hostname}/…` : null,
      briefingEnabled: values.get(TEAMS_KEYS.briefingEnabled) === "1",
    },
    azureDevOps: {
      configured: ado !== null,
      /** Whether the server has a usable token and address. No part of the token is ever sent. */
      serverToken,
      orgUrl: server?.orgUrl ?? null,
      project: values.get(ADO_KEYS.project) ?? null,
      targetProjectId: values.get(ADO_KEYS.targetProjectId) ?? null,
      lastSyncedAt: values.get(ADO_KEYS.syncedAt) ?? null,
      prAccess: prAccess === "denied" || prAccess === "error" ? prAccess : null,
      writeBackEnabled: ado !== null && values.get(ADO_CONNECTION_KEYS.writeBackEnabled) === "1",
      knownStates: knownStates?.states ?? [],
      stateMap: adoScope ? parseStoredStateMap(values.get(ADO_PREFERENCE_KEYS.stateMap), adoScope) : EMPTY_ADO_STATE_MAP,
      excludedStates: adoScope ? parseStoredExcludedStates(values.get(ADO_PREFERENCE_KEYS.excludedStates), adoScope) : [],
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
