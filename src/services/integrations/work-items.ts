import { and, eq, inArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { externalLinks, OWNER_TENANT, projects, pullRequests, settings, tasks } from "@/db/schema";
import { InvalidInputError } from "@/services/errors";
import { assertLinked, getOwnerDb, getScope } from "@/services/scope";
import type { SyncedSnapshot } from "@/services/validation";
import { fetchWorkItems, isDoneState, type WorkItem } from "./azure-devops";
import { ADO_KEYS, assertAzureOrgUrl, getAzureDevOpsConfig, nextSyncedAt, type AzureDevOpsConfig } from "./config";

const PROVIDER = "azure_devops";
const EXTERNAL_TYPE = "work_item";
const SYNC_TAG = "azure-devops";
/** Shown for a linked work item that was deleted, or that the token can no longer see. */
const REMOVED_STATE = "Removed";
const MAX_PROJECT_NAME = 64;
/** Personal access tokens are printable ASCII. Anything else could end up inside a header error. */
const PAT_FORMAT = /^[\x21-\x7e]{10,500}$/;

type Db = Awaited<ReturnType<typeof getOwnerDb>>;
type Link = typeof externalLinks.$inferSelect;
type Statement = BatchItem<"sqlite">;

const saveSetting = (db: Db, key: string, value: string) =>
  db
    .insert(settings)
    .values({ tenantId: OWNER_TENANT, key, value })
    .onConflictDoUpdate({ target: [settings.tenantId, settings.key], set: { value: sql`excluded.value` } });

/** Adds the task and its link, unless another sync linked the work item in the meantime. */
function createLinked(
  db: Db,
  item: WorkItem,
  externalId: string,
  url: string,
  projectId: string | null,
  now: string,
): Statement[] {
  const taskId = crypto.randomUUID();
  const { title, status, priority, dueDate } = item.snapshot;
  return [
    db.run(sql`
      INSERT INTO ${tasks} (
        id, tenantId, title, description, status, priority, dueDate, tagsJson, projectId, "order",
        recurrenceRule, recurrenceInterval, totalFocusMinutes, completedAt, createdAt, updatedAt
      )
      SELECT
        ${taskId}, ${OWNER_TENANT}, ${title}, '', ${status}, ${priority}, ${dueDate}, ${JSON.stringify([SYNC_TAG])},
        (SELECT id FROM ${projects} WHERE id = ${projectId} AND tenantId = ${OWNER_TENANT}),
        (SELECT COALESCE(MAX("order") + 1, 0) FROM ${tasks} WHERE tenantId = ${OWNER_TENANT}),
        'none', 1, 0, ${status === "done" ? now : null}, ${now}, ${now}
      WHERE NOT EXISTS (
        SELECT 1 FROM ${externalLinks}
        WHERE provider = ${PROVIDER} AND externalType = ${EXTERNAL_TYPE} AND externalId = ${externalId}
      )
    `),
    db.run(sql`
      INSERT INTO ${externalLinks} (
        id, provider, externalType, externalId, externalUrl, externalState, taskId, syncedSnapshot, lastSyncedAt
      )
      SELECT
        ${crypto.randomUUID()}, ${PROVIDER}, ${EXTERNAL_TYPE}, ${externalId}, ${url}, ${item.state}, ${taskId},
        ${JSON.stringify(item.snapshot)}, ${now}
      WHERE EXISTS (SELECT 1 FROM ${tasks} WHERE id = ${taskId})
    `),
  ];
}

/**
 * Changes only the task fields that still hold what the last sync wrote, so local edits stay.
 * The comparison happens inside the update, so an edit made while the sync ran is kept too.
 */
function updateTaskFields(db: Db, link: Link, next: SyncedSnapshot, now: string) {
  const baseline = (field: keyof SyncedSnapshot) =>
    sql`(SELECT json_extract(syncedSnapshot, ${`$.${field}`}) FROM ${externalLinks} WHERE id = ${link.id})`;
  const fields = ["title", "status", "priority", "dueDate"] as const;
  const merged = (field: keyof SyncedSnapshot) =>
    sql`CASE WHEN ${tasks[field]} IS ${baseline(field)} THEN ${next[field]} ELSE ${tasks[field]} END`;
  const changes = sql.join(
    fields.map((field) => sql`(${tasks[field]} IS ${baseline(field)} AND ${tasks[field]} IS NOT ${next[field]})`),
    sql` OR `,
  );
  const completedAt = next.status === "done" ? sql`COALESCE(${tasks.completedAt}, ${now})` : sql`NULL`;
  return db
    .update(tasks)
    .set({
      title: merged("title"),
      status: merged("status"),
      priority: merged("priority"),
      dueDate: merged("dueDate"),
      completedAt: sql`CASE WHEN ${tasks.status} IS ${baseline("status")} THEN ${completedAt} ELSE ${tasks.completedAt} END`,
      updatedAt: sql`CASE WHEN ${changes} THEN ${now} ELSE ${tasks.updatedAt} END`,
    })
    .where(and(eq(tasks.id, link.taskId!), eq(tasks.tenantId, OWNER_TENANT)));
}

/** Downloads first and writes once, so a failure leaves tasks and settings as they were. */
async function pull(config: AzureDevOpsConfig, previousSyncedAt: string | null) {
  const { orgUrl, organization } = assertAzureOrgUrl(config.orgUrl);
  const db = await getOwnerDb();
  const links = await db
    .select()
    .from(externalLinks)
    .where(and(eq(externalLinks.provider, PROVIDER), eq(externalLinks.externalType, EXTERNAL_TYPE)))
    .all();
  const prefix = `${organization}/`;
  // Links of an organization that was connected before are left alone: this token cannot read them.
  const linked = new Map(
    links.filter((link) => link.externalId.startsWith(prefix)).map((link) => [link.externalId, link]),
  );
  // Skip re-fetching already-terminal items on every sync; if one is re-opened and assigned to @Me, WIQL returns it.
  const activeLinked = new Map([...linked.entries()].filter(([, link]) => !isDoneState(link.externalState)));
  const items = await fetchWorkItems(
    { ...config, orgUrl },
    [...activeLinked.keys()].map((externalId) => Number(externalId.slice(prefix.length))),
  );

  const syncedAt = nextSyncedAt(previousSyncedAt);
  const updateLink = (link: Link, next: SyncedSnapshot, state: string, url: string): Statement[] => [
    // Before the link is updated, because the task update reads the old snapshot.
    updateTaskFields(db, link, next, syncedAt),
    db
      .update(externalLinks)
      .set({ syncedSnapshot: next, externalState: state, externalUrl: url, lastSyncedAt: syncedAt })
      .where(eq(externalLinks.id, link.id)),
  ];

  const missing = new Map(activeLinked);
  const writes = items.flatMap((item) => {
    const externalId = `${prefix}${item.id}`;
    const url = `${orgUrl}/${encodeURIComponent(item.project)}/_workitems/edit/${item.id}`;
    const link = linked.get(externalId);
    missing.delete(externalId);
    return link
      ? updateLink(link, item.snapshot, item.state, url)
      : createLinked(db, item, externalId, url, config.targetProjectId, syncedAt);
  });
  const removals = [...missing.values()].flatMap((link) =>
    // Work item links always have a snapshot and an address.
    updateLink(link, { ...link.syncedSnapshot!, status: "done" }, REMOVED_STATE, link.externalUrl!),
  );
  return { db, syncedAt, items: items.length, statements: [...writes, ...removals] };
}

export async function syncAzureDevOps() {
  const { config, lastSyncedAt } = await getAzureDevOpsConfig();
  if (!config) throw new InvalidInputError("Azure DevOps is not connected yet", "adoNotConfigured");
  const { db, syncedAt, items, statements } = await pull(config, lastSyncedAt);
  await db.batch([saveSetting(db, ADO_KEYS.syncedAt, syncedAt), ...statements]);
  return { items, syncedAt };
}

/**
 * Verifies a new connection by syncing with it, and saves it only then.
 * If anything fails, an existing connection stays untouched.
 */
export async function connectAndSyncAzureDevOps(input: AzureDevOpsConfig) {
  const { orgUrl } = assertAzureOrgUrl(input.orgUrl);
  const project = input.project.trim();
  if (!project || project.length > MAX_PROJECT_NAME || /[/\\?#%]/.test(project) || /^\.+$/.test(project)) {
    throw new InvalidInputError("Enter the Azure DevOps project name", "adoProjectInvalid");
  }
  const pat = input.pat.trim();
  if (!PAT_FORMAT.test(pat)) throw new InvalidInputError("This is not a personal access token", "adoTokenInvalid");
  const { targetProjectId } = input;
  // Reading the settings first refuses guests before anything else happens.
  const { config: previousConfig, lastSyncedAt } = await getAzureDevOpsConfig();
  await assertLinked(await getScope(), projects, targetProjectId);
  const { db, syncedAt, items, statements } = await pull({ orgUrl, project, pat, targetProjectId }, lastSyncedAt);
  const connectionChanged =
    previousConfig !== null &&
    (previousConfig.orgUrl !== orgUrl || previousConfig.project !== project || previousConfig.pat !== pat);
  try {
    await db.batch([
      saveSetting(db, ADO_KEYS.orgUrl, orgUrl),
      saveSetting(db, ADO_KEYS.project, project),
      saveSetting(db, ADO_KEYS.pat, pat),
      targetProjectId
        ? saveSetting(db, ADO_KEYS.targetProjectId, targetProjectId)
        : db
            .delete(settings)
            .where(and(eq(settings.tenantId, OWNER_TENANT), eq(settings.key, ADO_KEYS.targetProjectId))),
      saveSetting(db, ADO_KEYS.syncedAt, syncedAt),
      // Reset cached identity, PR access status and refresh lock whenever a connection is saved.
      db
        .delete(settings)
        .where(
          and(
            eq(settings.tenantId, OWNER_TENANT),
            inArray(settings.key, [ADO_KEYS.userId, ADO_KEYS.prAccess, ADO_KEYS.refreshClaim]),
          ),
        ),
      ...(connectionChanged ? [db.delete(pullRequests)] : []),
      ...statements,
    ]);
  } catch {
    // Database errors quote the values they were given, which here include the token.
    throw new Error("Could not save the Azure DevOps connection");
  }
  return { items, syncedAt };
}
