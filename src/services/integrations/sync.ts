import { and, eq, sql } from "drizzle-orm";
import { OWNER_TENANT, settings } from "@/db/schema";
import { InvalidInputError } from "@/services/errors";
import { getOwnerDb } from "@/services/scope";
import { syncCalendar } from "./calendar-events";
import { ADO_KEYS, getAzureDevOpsConfig, getIcsUrl } from "./config";
import { syncPullRequests } from "./pull-requests";
import { syncAzureDevOps } from "./work-items";

export const SYNC_PROVIDERS = ["outlook", "azure_devops"] as const;
export type SyncProvider = (typeof SYNC_PROVIDERS)[number];

/** Data older than this is refreshed when Dashboard or /tasks opens. */
export const ADO_STALE_MS = 15 * 60 * 1000;
/** Keeps an in-flight automatic refresh from starting a second one, while still recovering after a crash. */
const REFRESH_CLAIM_TTL_MS = 2 * 60 * 1000;

async function syncAllAzureDevOps() {
  const workItems = await syncAzureDevOps();
  const prs = await syncPullRequests();
  return { ...workItems, pullRequests: prs.pullRequests };
}

/** Syncs one provider, or every connected one. One that fails does not stop the others. */
export async function syncIntegrations(provider?: SyncProvider) {
  const wanted = provider
    ? [provider]
    : [
        ...((await getIcsUrl()) ? (["outlook"] as const) : []),
        ...((await getAzureDevOpsConfig()).config ? (["azure_devops"] as const) : []),
      ];
  if (wanted.length === 0) throw new InvalidInputError("Nothing is connected yet", "integrationsNotConfigured");

  const [outlook, azureDevOps] = await Promise.allSettled([
    wanted.includes("outlook") ? syncCalendar() : undefined,
    wanted.includes("azure_devops") ? syncAllAzureDevOps() : undefined,
  ]);
  if (outlook.status === "rejected") throw outlook.reason;
  if (azureDevOps.status === "rejected") throw azureDevOps.reason;
  return { outlook: outlook.value, azureDevOps: azureDevOps.value };
}

/**
 * Refreshes every connected Azure DevOps part when the last sync is over 15 minutes old.
 * A conditional settings upsert claims the run so parallel tabs only start one.
 */
export async function refreshAzureDevOpsIfStale() {
  const db = await getOwnerDb();
  const { config, lastSyncedAt } = await getAzureDevOpsConfig();
  if (!config) return { skipped: true as const, lastSyncedAt: null };

  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const staleCutoff = new Date(nowMs - ADO_STALE_MS).toISOString();
  const claimCutoff = new Date(nowMs - REFRESH_CLAIM_TTL_MS).toISOString();

  const claimed = await db.all<{ value: string }>(sql`
    INSERT INTO ${settings} (tenantId, key, value)
    SELECT ${OWNER_TENANT}, ${ADO_KEYS.refreshClaim}, ${now}
    WHERE NOT EXISTS (
      SELECT 1 FROM ${settings}
      WHERE tenantId = ${OWNER_TENANT} AND key = ${ADO_KEYS.syncedAt} AND value >= ${staleCutoff}
    )
    ON CONFLICT (tenantId, key) DO UPDATE
      SET value = excluded.value
      WHERE ${settings}.value <= ${claimCutoff}
    RETURNING value
  `);
  if (claimed.length === 0) {
    return { skipped: true as const, lastSyncedAt };
  }

  const azureDevOps = await syncAllAzureDevOps();
  await db
    .delete(settings)
    .where(and(eq(settings.tenantId, OWNER_TENANT), eq(settings.key, ADO_KEYS.refreshClaim), eq(settings.value, now)));
  return { skipped: false as const, azureDevOps };
}
