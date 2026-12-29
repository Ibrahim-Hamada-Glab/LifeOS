import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { externalLinks, OWNER_TENANT, projects, pullRequests, settings, tasks } from "@/db/schema";
import { isFinishedState, REMOVED_STATE, resolveTaskStatus } from "@/lib/ado-states";
import { InvalidInputError } from "@/services/errors";
import { assertLinked, getOwnerDb, getScope } from "@/services/scope";
import type { ExternalMetadata, SyncedSnapshot } from "@/services/validation";
import {
  adoStateSettingsSchema,
  isKnownStatesFresh,
  serializeScopedExcludedStates,
  serializeScopedStateMap,
  type AdoKnownState,
  type AdoKnownStates,
  type AdoStateMap,
  type AdoStateSettingsInput,
} from "./ado-states";
import { discoverWorkItemStates, fetchWorkItems, type WorkItem } from "./azure-devops";
import {
  ADO_CONNECTION_KEYS,
  ADO_KEYS,
  ADO_PREFERENCE_KEYS,
  assertAzureOrgUrl,
  getAzureDevOpsConfig,
  getAzureDevOpsStatePreferences,
  nextSyncedAt,
  type AzureDevOpsConfig,
} from "./config";

const PROVIDER = "azure_devops";
const EXTERNAL_TYPE = "work_item";
const SYNC_TAG = "azure-devops";
const MAX_PROJECT_NAME = 64;
/** How often a new mapping is applied again to links that a sync changed at the same moment. */
const MAX_REMAP_ATTEMPTS = 3;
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
  const completedAt = status === "done" ? (item.metadata.finishedAt ?? now) : null;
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
        'none', 1, 0, ${completedAt}, ${now}, ${now}
      WHERE NOT EXISTS (
        SELECT 1 FROM ${externalLinks}
        WHERE provider = ${PROVIDER} AND externalType = ${EXTERNAL_TYPE} AND externalId = ${externalId}
      )
    `),
    db.run(sql`
      INSERT INTO ${externalLinks} (
        id, provider, externalType, externalId, externalUrl, externalState, taskId, syncedSnapshot, externalMetadata, lastSyncedAt
      )
      SELECT
        ${crypto.randomUUID()}, ${PROVIDER}, ${EXTERNAL_TYPE}, ${externalId}, ${url}, ${item.state}, ${taskId},
        ${JSON.stringify(item.snapshot)}, ${JSON.stringify(item.metadata)}, ${now}
      WHERE EXISTS (SELECT 1 FROM ${tasks} WHERE id = ${taskId})
    `),
  ];
}

/**
 * Changes only the task fields that still hold what the last sync wrote, so local edits stay.
 * The comparison happens inside the update, so an edit made while the sync ran is kept too.
 */
function updateTaskFields(
  db: Db,
  link: Link,
  next: SyncedSnapshot,
  now: string,
  options?: { finishedAt?: string; minRev?: number; ifSyncedAt?: string },
) {
  const baseline = (field: keyof SyncedSnapshot) =>
    sql`(SELECT json_extract(syncedSnapshot, ${`$.${field}`}) FROM ${externalLinks} WHERE id = ${link.id})`;
  const fields = ["title", "status", "priority", "dueDate"] as const;
  const merged = (field: keyof SyncedSnapshot) =>
    sql`CASE WHEN ${tasks[field]} IS ${baseline(field)} THEN ${next[field]} ELSE ${tasks[field]} END`;
  const changes = sql.join(
    fields.map((field) => sql`(${tasks[field]} IS ${baseline(field)} AND ${tasks[field]} IS NOT ${next[field]})`),
    sql` OR `,
  );
  const doneAt = options?.finishedAt ?? now;
  const completedAt = next.status === "done" ? sql`COALESCE(${tasks.completedAt}, ${doneAt})` : sql`NULL`;
  const storedRev = sql`(SELECT json_extract(${externalLinks.externalMetadata}, '$.rev') FROM ${externalLinks} WHERE ${eq(externalLinks.id, link.id)})`;
  const revGuard =
    options?.minRev !== undefined ? sql`(${storedRev} IS NULL OR ${storedRev} <= ${options.minRev})` : undefined;
  const syncedAtGuard =
    options?.ifSyncedAt !== undefined
      ? sql`EXISTS (SELECT 1 FROM ${externalLinks} WHERE id = ${link.id} AND lastSyncedAt = ${options.ifSyncedAt})`
      : undefined;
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
    .where(and(eq(tasks.id, link.taskId!), eq(tasks.tenantId, OWNER_TENANT), revGuard, syncedAtGuard));
}

/** Downloads first and writes once, so a failure leaves tasks and settings as they were. */
async function pull(config: AzureDevOpsConfig, previousSyncedAt: string | null, { refreshStates }: { refreshStates: boolean }) {
  const { orgUrl, organization } = assertAzureOrgUrl(config.orgUrl);
  const db = await getOwnerDb();
  const prefs = await getAzureDevOpsStatePreferences(orgUrl, config.project);

  let discoveredKnownStates: AdoKnownStates | null = null;
  let activeKnownStates: AdoKnownState[] = prefs.knownStates?.states ?? [];
  if (refreshStates || !isKnownStatesFresh(prefs.knownStates)) {
    try {
      const states = await discoverWorkItemStates({ ...config, orgUrl });
      discoveredKnownStates = { fetchedAt: new Date().toISOString(), states, organization, project: config.project };
      activeKnownStates = states;
    } catch (error) {
      if (error instanceof InvalidInputError && error.code === "adoAuthFailed") throw error;
      // Discovery failure falls back to saved states, then name-based rules, so sync stays resilient.
    }
  }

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
  const isFinished = (link: Link) =>
    isFinishedState(
      link.externalState,
      link.externalMetadata?.workItemType,
      activeKnownStates,
      link.externalMetadata?.stateCategory,
    );
  // Skip re-fetching finished links on every sync, except once to backfill null metadata from older schemas.
  const activeLinked = new Map([...linked.entries()].filter(([, link]) => !isFinished(link)));
  const backfillLinked = new Map(
    [...linked.entries()].filter(([, link]) => isFinished(link) && link.externalMetadata === null),
  );
  const idOf = (externalId: string) => Number(externalId.slice(prefix.length));
  const fetchIds = [...activeLinked.keys(), ...backfillLinked.keys()].map(idOf);
  const finishedIds = [...linked.keys()].filter((externalId) => !activeLinked.has(externalId)).map(idOf);
  const items = await fetchWorkItems({ ...config, orgUrl }, fetchIds, {
    stateMap: prefs.stateMap,
    excludedStates: prefs.excludedStates,
    knownStates: activeKnownStates,
    finishedIds,
  });

  const syncedAt = nextSyncedAt(previousSyncedAt);
  const updateLink = (
    link: Link,
    next: SyncedSnapshot,
    state: string,
    url: string,
    metadata: ExternalMetadata,
    checkRev: boolean,
  ): Statement[] => {
    const minRev = checkRev ? metadata.rev : undefined;
    const revGuard =
      minRev !== undefined
        ? sql`(json_extract(${externalLinks.externalMetadata}, '$.rev') IS NULL OR json_extract(${externalLinks.externalMetadata}, '$.rev') <= ${minRev})`
        : undefined;
    return [
      // Before the link is updated, because the task update reads the old snapshot and rev.
      updateTaskFields(db, link, next, syncedAt, { finishedAt: metadata.finishedAt, minRev }),
      db
        .update(externalLinks)
        .set({
          syncedSnapshot: next,
          externalState: state,
          externalUrl: url,
          externalMetadata: metadata,
          lastSyncedAt: syncedAt,
        })
        .where(and(eq(externalLinks.id, link.id), revGuard)),
    ];
  };

  const missingActive = new Map(activeLinked);
  const missingBackfill = new Map(backfillLinked);
  let syncedCount = 0;
  const writes = items.flatMap((item) => {
    const externalId = `${prefix}${item.id}`;
    const url = `${orgUrl}/${encodeURIComponent(item.project)}/_workitems/edit/${item.id}`;
    const link = linked.get(externalId);
    missingActive.delete(externalId);
    missingBackfill.delete(externalId);
    if (!link) {
      // States finished in only some types are left out of WIQL NOT IN and filtered here, never dropping linked items.
      if (isFinishedState(item.state, item.metadata.workItemType, activeKnownStates, item.metadata.stateCategory)) {
        return [];
      }
      syncedCount += 1;
      return createLinked(db, item, externalId, url, config.targetProjectId, syncedAt);
    }
    syncedCount += 1;
    return updateLink(link, item.snapshot, item.state, url, item.metadata, true);
  });
  const removals = [...missingActive.values()].flatMap((link) => {
    const { stateColor: _color, ...prevMeta } = link.externalMetadata ?? {};
    // The saved date is the last state change. The item went away only now.
    const removedMeta: ExternalMetadata = { ...prevMeta, stateCategory: "Removed", finishedAt: syncedAt };
    // Work item links always have a snapshot and an address.
    return updateLink(link, { ...link.syncedSnapshot!, status: "done" }, REMOVED_STATE, link.externalUrl!, removedMeta, false);
  });
  const backfillMissing = [...missingBackfill.values()].map((link) =>
    // Missing finished links keep their state and get {} so they are never backfilled again.
    db
      .update(externalLinks)
      .set({ externalMetadata: {} })
      .where(and(eq(externalLinks.id, link.id), isNull(externalLinks.externalMetadata))),
  );
  const knownStatesStatements: Statement[] = discoveredKnownStates
    ? [saveSetting(db, ADO_CONNECTION_KEYS.knownStates, JSON.stringify(discoveredKnownStates))]
    : refreshStates && !prefs.knownStates
      ? [
          db
            .delete(settings)
            .where(and(eq(settings.tenantId, OWNER_TENANT), eq(settings.key, ADO_CONNECTION_KEYS.knownStates))),
        ]
      : [];

  return {
    db,
    syncedAt,
    items: syncedCount,
    stateMap: prefs.stateMap,
    statements: [...knownStatesStatements, ...writes, ...removals, ...backfillMissing],
  };
}

export async function syncAzureDevOps() {
  const { config, lastSyncedAt } = await getAzureDevOpsConfig();
  if (!config) throw new InvalidInputError("Azure DevOps is not connected yet", "adoNotConfigured");
  const { db, syncedAt, items, stateMap, statements } = await pull(config, lastSyncedAt, { refreshStates: false });
  await db.batch([saveSetting(db, ADO_KEYS.syncedAt, syncedAt), ...statements]);
  await applyNewerMapping(db, config, stateMap);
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
  const { db, syncedAt, items, stateMap, statements } = await pull({ orgUrl, project, pat, targetProjectId }, lastSyncedAt, {
    refreshStates: true,
  });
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
      // Reset the PR access status and refresh lock whenever a connection is saved.
      db
        .delete(settings)
        .where(
          and(
            eq(settings.tenantId, OWNER_TENANT),
            inArray(settings.key, [ADO_KEYS.prAccess, ADO_KEYS.refreshClaim]),
          ),
        ),
      ...(connectionChanged ? [db.delete(pullRequests)] : []),
      ...statements,
    ]);
  } catch {
    // Database errors quote the values they were given, which here include the token.
    throw new Error("Could not save the Azure DevOps connection");
  }
  await applyNewerMapping(db, { orgUrl, project }, stateMap);
  return { items, syncedAt };
}

/** The updates that bring the linked tasks of an organization in line with a mapping, from what is saved locally. */
async function remapStatements(
  db: Db,
  organization: string,
  stateMap: AdoStateMap,
  knownStates: readonly AdoKnownState[],
): Promise<Statement[]> {
  const prefix = `${organization}/`;
  const links = await db
    .select()
    .from(externalLinks)
    .where(
      and(
        eq(externalLinks.provider, PROVIDER),
        eq(externalLinks.externalType, EXTERNAL_TYPE),
        isNotNull(externalLinks.taskId),
      ),
    )
    .all();

  const now = new Date().toISOString();
  return links.flatMap((link): Statement[] => {
    if (!link.externalId.startsWith(prefix) || !link.syncedSnapshot) return [];
    const status = resolveTaskStatus(
      link.externalState,
      link.externalMetadata?.workItemType,
      stateMap,
      knownStates,
      link.externalMetadata?.stateCategory,
    );
    if (status === link.syncedSnapshot.status) return [];
    const next: SyncedSnapshot = { ...link.syncedSnapshot, status };
    // A sync that wrote after the links were read has newer values, so both updates skip that link.
    return [
      updateTaskFields(db, link, next, now, {
        finishedAt: link.externalMetadata?.finishedAt,
        ifSyncedAt: link.lastSyncedAt,
      }),
      db
        .update(externalLinks)
        .set({ syncedSnapshot: next })
        .where(and(eq(externalLinks.id, link.id), eq(externalLinks.lastSyncedAt, link.lastSyncedAt))),
    ];
  });
}

/** Applies a mapping, saving `extra` with the first write. Reads again until no link changed in between. */
async function remapLinks(
  db: Db,
  organization: string,
  stateMap: AdoStateMap,
  knownStates: readonly AdoKnownState[],
  extra: Statement[] = [],
) {
  let pending = extra;
  for (let attempt = 0; attempt < MAX_REMAP_ATTEMPTS; attempt += 1) {
    const [first, ...rest] = [...pending, ...(await remapStatements(db, organization, stateMap, knownStates))];
    if (!first) return;
    await db.batch([first, ...rest]);
    pending = [];
  }
}

/** A mapping saved while a sync was downloading was not used by that sync, so it is applied afterwards. */
async function applyNewerMapping(
  db: Db,
  { orgUrl, project }: Pick<AzureDevOpsConfig, "orgUrl" | "project">,
  usedMap: AdoStateMap,
) {
  const { stateMap, knownStates } = await getAzureDevOpsStatePreferences(orgUrl, project);
  if (JSON.stringify(stateMap) === JSON.stringify(usedMap)) return;
  await remapLinks(db, assertAzureOrgUrl(orgUrl).organization, stateMap, knownStates?.states ?? []);
}

/**
 * Saves state mapping and exclusions for the connected project, and re-evaluates all links of the connected
 * organization locally (including finished ones). Locally edited task statuses stay untouched.
 */
export async function saveAzureDevOpsStateSettings(input: AdoStateSettingsInput) {
  const parsed = adoStateSettingsSchema.parse(input);
  const { config } = await getAzureDevOpsConfig();
  if (!config) throw new InvalidInputError("Azure DevOps is not connected yet", "adoNotConfigured");

  const { organization } = assertAzureOrgUrl(config.orgUrl);
  const scope = { organization, project: config.project };
  const { knownStates } = await getAzureDevOpsStatePreferences(config.orgUrl, config.project);
  const db = await getOwnerDb();
  await remapLinks(db, organization, parsed.stateMap, knownStates?.states ?? [], [
    saveSetting(db, ADO_PREFERENCE_KEYS.stateMap, serializeScopedStateMap(scope, parsed.stateMap)),
    saveSetting(db, ADO_PREFERENCE_KEYS.excludedStates, serializeScopedExcludedStates(scope, parsed.excludedStates)),
  ]);
}
