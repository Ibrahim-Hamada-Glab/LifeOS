import { z } from "zod";
import {
  EMPTY_ADO_STATE_MAP,
  escapeWiqlString,
  findKnownState,
  isDoneState,
  normalizeStateColor,
  resolveTaskStatus,
  wiqlExcludedStates,
} from "@/lib/ado-states";
import { toDateInTimeZone } from "@/lib/date";
import { MAX_TITLE } from "@/lib/limits";
import { InvalidInputError } from "@/services/errors";
import type { ExternalMetadata, SyncedSnapshot } from "@/services/validation";
import type { AdoKnownState, AdoStateMap } from "./ado-states";
import type { AzureDevOpsConfig } from "./config";
import { readLimited } from "./http";

const API_VERSION = "7.1";
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 2_000_000;
/** Work item type definitions include form XML and can be much larger than normal responses. */
const WORK_ITEM_TYPES_MAX_BYTES = 10_000_000;
const MAX_REDIRECTS = 3;
const STATES_CONCURRENCY = 5;
/** The most open work items one sync adds. */
export const MAX_OPEN_ITEMS = 200;
/** How many finished items one query checks for being reopened. Keeps the query below the 32K characters allowed. */
const REOPEN_CHUNK = 1000;
/** The most work items the batch API returns at once. */
const BATCH_SIZE = 200;
const FIELDS = [
  "System.Title",
  "System.State",
  "System.TeamProject",
  "System.WorkItemType",
  "System.IterationPath",
  "System.AreaPath",
  "System.Tags",
  "Microsoft.VSTS.Common.Priority",
  "Microsoft.VSTS.Scheduling.DueDate",
  "Microsoft.VSTS.Scheduling.TargetDate",
  "Microsoft.VSTS.Common.ClosedDate",
  "Microsoft.VSTS.Common.StateChangeDate",
];

const fetchFailed = () => new InvalidInputError("Could not reach Azure DevOps", "adoFetchFailed");
const authFailed = () => new InvalidInputError("Azure DevOps refused the token", "adoAuthFailed");
const notFound = () => new InvalidInputError("The organization or project was not found", "adoNotFound");
const tooLarge = () => new InvalidInputError("The Azure DevOps answer is too large", "adoTooLarge");

type RequestOptions = {
  pat: string;
  orgUrl: string;
  /** Sent as JSON with POST. Without it the request is a GET. */
  body?: unknown;
  /** Some answers, such as the work item types, are larger than the usual limit. */
  maxBytes?: number;
};

/**
 * Calls Azure DevOps with the token and returns its JSON. A redirect is only followed within the same organization prefix, so
 * the token never reaches another host or organization address. Errors never carry the token.
 */
export async function requestAzure(
  address: string,
  { pat, orgUrl, body, maxBytes = MAX_BYTES }: RequestOptions,
): Promise<unknown> {
  const hasBody = body !== undefined;
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const allowedPrefix = `${orgUrl.toLowerCase()}/`;
  let url = new URL(address);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const response = await fetch(url, {
        method: hasBody ? "POST" : "GET",
        redirect: "manual",
        signal,
        cache: "no-store",
        headers: {
          Accept: "application/json",
          ...(hasBody ? { "Content-Type": "application/json" } : {}),
          Authorization: `Basic ${Buffer.from(`:${pat}`).toString("base64")}`,
        },
        body: hasBody ? JSON.stringify(body) : undefined,
      });
      const location = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
      if (location) {
        const next = new URL(location, url);
        if (
          next.origin !== url.origin ||
          !next.href.toLowerCase().startsWith(allowedPrefix) ||
          next.username ||
          next.password
        ) {
          throw fetchFailed();
        }
        url = next;
        continue;
      }
      // A bad token is answered with 401, or with a sign-in page and status 203.
      if (response.status === 401 || response.status === 403 || response.status === 203) throw authFailed();
      if (response.status === 404) throw notFound();
      if (!response.ok) throw fetchFailed();
      return JSON.parse(await readLimited(response, maxBytes, tooLarge));
    }
    throw fetchFailed();
  } catch (error) {
    throw error instanceof InvalidInputError ? error : fetchFailed();
  }
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw fetchFailed();
  return result.data;
}

const querySchema = z.object({ workItems: z.array(z.object({ id: z.number().int().positive() })) });
const itemSchema = z.object({
  id: z.number().int().positive(),
  rev: z.number().int().min(0).optional(),
  fields: z.record(z.string(), z.unknown()),
});
/** Items that were deleted, or that the token cannot see, come back as null. */
const batchSchema = z.object({ value: z.array(itemSchema.nullable()) });
const workItemTypesSchema = z.object({
  value: z.array(z.object({ name: z.string(), isDisabled: z.boolean().optional() })),
});
const workItemStatesSchema = z.object({
  value: z.array(
    z.object({
      name: z.string(),
      color: z.string().nullable().optional(),
      category: z.string().nullable().optional(),
    }),
  ),
});

export type WorkItem = {
  id: number;
  project: string;
  state: string;
  snapshot: SyncedSnapshot;
  metadata: ExternalMetadata;
};

const PRIORITIES: Record<number, SyncedSnapshot["priority"]> = { 1: "high", 2: "medium", 3: "low", 4: "low" };

export { isDoneState };

function dayOf(value: unknown): string | null {
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? toDateInTimeZone(new Date(time)) : null;
}

function isoInstantOf(value: unknown): string | undefined {
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
}

const textOf = (value: unknown) => (typeof value === "string" ? value.trim() : "");

function parseTags(value: unknown): string[] | undefined {
  if (typeof value !== "string") return undefined;
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of value.split(";")) {
    const tag = raw.trim().slice(0, 128);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
    if (tags.length >= 100) break;
  }
  return tags.length > 0 ? tags : undefined;
}

/** Runs async work over items with a fixed parallelism cap. */
async function mapLimited<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return results;
}

/** Lists every enabled work item type in the project and its states, categories and colors. */
export async function discoverWorkItemStates({
  orgUrl,
  project,
  pat,
}: Pick<AzureDevOpsConfig, "orgUrl" | "project" | "pat">): Promise<AdoKnownState[]> {
  const encodedProject = encodeURIComponent(project);
  const rawTypes = await requestAzure(`${orgUrl}/${encodedProject}/_apis/wit/workitemtypes?api-version=${API_VERSION}`, {
    pat,
    orgUrl,
    maxBytes: WORK_ITEM_TYPES_MAX_BYTES,
  });
  const types = parse(workItemTypesSchema, rawTypes)
    .value.filter((entry) => !entry.isDisabled && entry.name.trim().length > 0)
    .map((entry) => entry.name.trim().slice(0, 128));

  const perType = await mapLimited(types, STATES_CONCURRENCY, async (typeName) => {
    const rawStates = await requestAzure(
      `${orgUrl}/${encodedProject}/_apis/wit/workitemtypes/${encodeURIComponent(typeName)}/states?api-version=${API_VERSION}`,
      { pat, orgUrl },
    );
    const states: AdoKnownState[] = [];
    for (const entry of parse(workItemStatesSchema, rawStates).value) {
      const stateName = entry.name.trim().slice(0, 128);
      if (!stateName) continue;
      const color = normalizeStateColor(entry.color);
      states.push({
        type: typeName,
        state: stateName,
        category: textOf(entry.category).slice(0, 64),
        ...(color ? { color } : {}),
      });
    }
    return states;
  });

  return perType.flat();
}

function buildItemsQuery(operator: "IN" | "NOT IN", states: readonly string[], ids: readonly number[] = []): string {
  const condition =
    states.length > 0
      ? ` AND [System.State] ${operator} (${states.map((name) => `'${escapeWiqlString(name)}'`).join(", ")})`
      : "";
  const idCondition = ids.length > 0 ? ` AND [System.Id] IN (${ids.join(", ")})` : "";
  return (
    `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.AssignedTo] = @Me` +
    `${condition}${idCondition} ORDER BY [System.ChangedDate] DESC`
  );
}

type ResolveContext = {
  stateMap: AdoStateMap;
  knownStates: readonly AdoKnownState[];
};

function toWorkItem(
  { id, rev, fields }: z.infer<typeof itemSchema>,
  fallbackProject: string,
  { stateMap, knownStates }: ResolveContext,
): WorkItem {
  const state = textOf(fields["System.State"]) || "New";
  const workItemType = textOf(fields["System.WorkItemType"]).slice(0, 128) || undefined;
  const iterationPath = textOf(fields["System.IterationPath"]).slice(0, 512) || undefined;
  const areaPath = textOf(fields["System.AreaPath"]).slice(0, 512) || undefined;
  const tags = parseTags(fields["System.Tags"]);
  const known = findKnownState(knownStates, state, workItemType);
  const stateColor = normalizeStateColor(known?.color);
  const stateCategory = known?.category.slice(0, 64) || undefined;
  const finishedAt =
    isoInstantOf(fields["Microsoft.VSTS.Common.ClosedDate"]) ??
    isoInstantOf(fields["Microsoft.VSTS.Common.StateChangeDate"]);

  const metadata: ExternalMetadata = {
    ...(workItemType ? { workItemType } : {}),
    ...(iterationPath ? { iterationPath } : {}),
    ...(areaPath ? { areaPath } : {}),
    ...(tags ? { tags } : {}),
    ...(stateColor ? { stateColor } : {}),
    ...(stateCategory ? { stateCategory } : {}),
    ...(rev !== undefined ? { rev } : {}),
    ...(finishedAt ? { finishedAt } : {}),
  };

  return {
    id,
    project: textOf(fields["System.TeamProject"]) || fallbackProject,
    state,
    snapshot: {
      title: textOf(fields["System.Title"]).slice(0, MAX_TITLE).trim() || `#${id}`,
      status: resolveTaskStatus(state, workItemType, stateMap, knownStates),
      priority: PRIORITIES[Number(fields["Microsoft.VSTS.Common.Priority"])] ?? "medium",
      dueDate: dayOf(fields["Microsoft.VSTS.Scheduling.DueDate"] ?? fields["Microsoft.VSTS.Scheduling.TargetDate"]),
    },
    metadata,
  };
}

export type FetchWorkItemsOptions = {
  stateMap?: AdoStateMap;
  excludedStates?: readonly string[];
  knownStates?: readonly AdoKnownState[];
  /** Linked items that were finished at the last sync. They are fetched only when reopened. */
  finishedIds?: readonly number[];
};

/** The open work items assigned to the token's user, and the current state of the already linked ones. */
export async function fetchWorkItems(
  { orgUrl, project, pat }: AzureDevOpsConfig,
  linkedIds: number[],
  { stateMap = EMPTY_ADO_STATE_MAP, excludedStates = [], knownStates = [], finishedIds = [] }: FetchWorkItemsOptions = {},
) {
  const queryIds = async (query: string, limit = MAX_OPEN_ITEMS) => {
    const answer = await requestAzure(
      `${orgUrl}/${encodeURIComponent(project)}/_apis/wit/wiql?$top=${limit}&api-version=${API_VERSION}`,
      { pat, orgUrl, body: { query } },
    );
    return parse(querySchema, answer)
      .workItems.slice(0, limit)
      .map((item) => item.id);
  };
  const finishedNames = new Set(wiqlExcludedStates(knownStates, []).map((name) => name.toLowerCase()));
  const openButExcluded = excludedStates.filter((name) => !finishedNames.has(name.toLowerCase()));
  const finished = new Set(finishedIds);
  const reopenChunks =
    openButExcluded.length > 0
      ? Array.from({ length: Math.ceil(finishedIds.length / REOPEN_CHUNK) }, (_, index) =>
          finishedIds.slice(index * REOPEN_CHUNK, (index + 1) * REOPEN_CHUNK),
        )
      : [];
  const [openIds, excludedIds] = await Promise.all([
    queryIds(buildItemsQuery("NOT IN", wiqlExcludedStates(knownStates, excludedStates))),
    // The first query leaves out excluded states, so a finished item reopened into one needs its own.
    // It names the finished items, so other items in those states cannot push one past the limit.
    mapLimited(reopenChunks, STATES_CONCURRENCY, (chunk) =>
      queryIds(buildItemsQuery("IN", openButExcluded, chunk), REOPEN_CHUNK),
    ),
  ]);
  const reopenedIds = excludedIds.flat().filter((id) => finished.has(id));
  const ids = [...new Set([...openIds, ...linkedIds, ...reopenedIds])];

  const items: WorkItem[] = [];
  for (let start = 0; start < ids.length; start += BATCH_SIZE) {
    const batch = await requestAzure(`${orgUrl}/_apis/wit/workitemsbatch?api-version=${API_VERSION}`, {
      pat,
      orgUrl,
      body: { ids: ids.slice(start, start + BATCH_SIZE), fields: FIELDS, errorPolicy: "omit" },
    });
    for (const item of parse(batchSchema, batch).value) {
      if (item) items.push(toWorkItem(item, project, { stateMap, knownStates }));
    }
  }
  return items;
}
