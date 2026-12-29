import { z } from "zod";
import { toDateInTimeZone } from "@/lib/date";
import { MAX_TITLE } from "@/lib/limits";
import { InvalidInputError } from "@/services/errors";
import type { SyncedSnapshot } from "@/services/validation";
import type { AzureDevOpsConfig } from "./config";
import { readLimited } from "./http";

const API_VERSION = "7.1";
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 2_000_000;
const MAX_REDIRECTS = 3;
/** The most open work items one sync adds. */
export const MAX_OPEN_ITEMS = 200;
/** The most work items the batch API returns at once. */
const BATCH_SIZE = 200;
const FIELDS = [
  "System.Title",
  "System.State",
  "System.TeamProject",
  "Microsoft.VSTS.Common.Priority",
  "Microsoft.VSTS.Scheduling.DueDate",
  "Microsoft.VSTS.Scheduling.TargetDate",
];
const OPEN_ITEMS_QUERY =
  "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.AssignedTo] = @Me " +
  "AND [System.State] NOT IN ('Closed', 'Done', 'Removed') ORDER BY [System.ChangedDate] DESC";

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
const itemSchema = z.object({ id: z.number().int().positive(), fields: z.record(z.string(), z.unknown()) });
/** Items that were deleted, or that the token cannot see, come back as null. */
const batchSchema = z.object({ value: z.array(itemSchema.nullable()) });

export type WorkItem = { id: number; project: string; state: string; snapshot: SyncedSnapshot };

const TODO_STATES = new Set(["new", "to do", "proposed", "approved", "open", "ready", "backlog"]);
const DONE_STATES = new Set(["closed", "done", "completed", "removed"]);
const PRIORITIES: Record<number, SyncedSnapshot["priority"]> = { 1: "high", 2: "medium", 3: "low", 4: "low" };

export const isDoneState = (state: string) => DONE_STATES.has(state.toLowerCase());

/** Projects can add their own states. One that is neither new nor finished counts as being worked on. */
function statusOf(state: string): SyncedSnapshot["status"] {
  const name = state.toLowerCase();
  if (DONE_STATES.has(name)) return "done";
  return TODO_STATES.has(name) ? "todo" : "in_progress";
}

function dayOf(value: unknown): string | null {
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? toDateInTimeZone(new Date(time)) : null;
}

const textOf = (value: unknown) => (typeof value === "string" ? value.trim() : "");

function toWorkItem({ id, fields }: z.infer<typeof itemSchema>, fallbackProject: string): WorkItem {
  const state = textOf(fields["System.State"]) || "New";
  return {
    id,
    project: textOf(fields["System.TeamProject"]) || fallbackProject,
    state,
    snapshot: {
      title: textOf(fields["System.Title"]).slice(0, MAX_TITLE).trim() || `#${id}`,
      status: statusOf(state),
      priority: PRIORITIES[Number(fields["Microsoft.VSTS.Common.Priority"])] ?? "medium",
      dueDate: dayOf(fields["Microsoft.VSTS.Scheduling.DueDate"] ?? fields["Microsoft.VSTS.Scheduling.TargetDate"]),
    },
  };
}

/** The open work items assigned to the token's user, and the current state of the already linked ones. */
export async function fetchWorkItems({ orgUrl, project, pat }: AzureDevOpsConfig, linkedIds: number[]) {
  const query = await requestAzure(
    `${orgUrl}/${encodeURIComponent(project)}/_apis/wit/wiql?$top=${MAX_OPEN_ITEMS}&api-version=${API_VERSION}`,
    { pat, orgUrl, body: { query: OPEN_ITEMS_QUERY } },
  );
  const openIds = parse(querySchema, query)
    .workItems.slice(0, MAX_OPEN_ITEMS)
    .map((item) => item.id);
  const ids = [...new Set([...openIds, ...linkedIds])];

  const items: WorkItem[] = [];
  for (let start = 0; start < ids.length; start += BATCH_SIZE) {
    const batch = await requestAzure(`${orgUrl}/_apis/wit/workitemsbatch?api-version=${API_VERSION}`, {
      pat,
      orgUrl,
      body: { ids: ids.slice(start, start + BATCH_SIZE), fields: FIELDS, errorPolicy: "omit" },
    });
    for (const item of parse(batchSchema, batch).value) if (item) items.push(toWorkItem(item, project));
  }
  return items;
}
