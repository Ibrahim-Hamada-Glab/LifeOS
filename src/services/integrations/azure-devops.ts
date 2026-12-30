import { z } from "zod";
import type { ErrorCode } from "@/i18n/error-text";
import {
  compareAdoStates,
  EMPTY_ADO_STATE_MAP,
  escapeWiqlString,
  findKnownState,
  isDoneState,
  normalizeStateColor,
  resolveTaskStatus,
  wiqlExcludedStates,
} from "@/lib/ado-states";
import { dayStartsAt, toDateInTimeZone } from "@/lib/date";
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
/** Cap for reading HTTP 400 rule validation error bodies on state PATCH. */
const ERROR_BODY_MAX_BYTES = 200_000;
const MAX_RULE_FIELDS = 10;
const MAX_ALLOWED_VALUES = 500;
const MAX_TEXT_FIELD_LENGTH = 255;
const FIELD_REF_RE = /^[A-Za-z0-9._-]{1,128}$/;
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
const tooLarge = () => new InvalidInputError("The Azure DevOps answer is too large", "adoTooLarge");
export const fieldInvalid = () =>
  new InvalidInputError("One or more field values are not valid for Azure DevOps.", "adoFieldInvalid");
const writeForbidden = () =>
  new InvalidInputError(
    "Azure DevOps refused the state change. Check that the server token has Work Items (Read & Write) permission.",
    "adoWriteForbidden",
  );

export type AdoFieldStatusFlag =
  | "required"
  | "hasValues"
  | "limitedToValues"
  | "invalidEmpty"
  | "invalidListValue";

const KNOWN_STATUS_FLAGS = new Map<string, AdoFieldStatusFlag>([
  ["required", "required"],
  ["hasvalues", "hasValues"],
  ["limitedtovalues", "limitedToValues"],
  ["invalidempty", "invalidEmpty"],
  ["invalidlistvalue", "invalidListValue"],
]);

export type AdoRuleValidationField = {
  referenceName: string;
  flags: AdoFieldStatusFlag[];
};

export function isValidFieldReferenceName(value: string): boolean {
  return FIELD_REF_RE.test(value) && !/^\.+$/.test(value);
}

function parseFieldStatusFlags(raw: unknown): AdoFieldStatusFlag[] {
  if (typeof raw !== "string") return [];
  const found = new Set<AdoFieldStatusFlag>();
  for (const token of raw.split(",")) {
    const flag = KNOWN_STATUS_FLAGS.get(token.trim().toLowerCase());
    if (flag) found.add(flag);
  }
  return [...found];
}

function extractRuleValidationFields(raw: unknown): AdoRuleValidationField[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const customProps = (raw as Record<string, unknown>).customProperties;
  if (!customProps || typeof customProps !== "object" || Array.isArray(customProps)) return [];
  const props = customProps as Record<string, unknown>;

  const rawErrors = props.RuleValidationErrors;
  if (Array.isArray(rawErrors) && rawErrors.length > 0) {
    const byKey = new Map<string, AdoRuleValidationField>();
    for (const entry of rawErrors) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const rec = entry as Record<string, unknown>;
      const rawRef =
        typeof rec.fieldReferenceName === "string"
          ? rec.fieldReferenceName
          : typeof rec.FieldReferenceName === "string"
            ? rec.FieldReferenceName
            : null;
      if (rawRef === null) continue;
      if (!isValidFieldReferenceName(rawRef)) return [];
      const key = rawRef.toLowerCase();
      const flags = parseFieldStatusFlags(rec.fieldStatusFlags ?? rec.FieldStatusFlags);
      if (key === "system.state") {
        return [{ referenceName: rawRef, flags }];
      }
      const existing = byKey.get(key);
      if (existing) {
        for (const flag of flags) {
          if (!existing.flags.includes(flag)) existing.flags.push(flag);
        }
      } else if (byKey.size < MAX_RULE_FIELDS) {
        byKey.set(key, { referenceName: rawRef, flags });
      }
    }
    return [...byKey.values()];
  }

  if (typeof props.FieldReferenceName === "string" && props.FieldReferenceName.length > 0) {
    if (!isValidFieldReferenceName(props.FieldReferenceName)) return [];
    return [{ referenceName: props.FieldReferenceName, flags: [] }];
  }
  return [];
}

/** Carries the HTTP status inside this module without exposing raw ADO text. */
class AzureResponseError extends InvalidInputError {
  constructor(
    message: string,
    code: ErrorCode,
    readonly httpStatus: number,
    readonly ruleFields?: AdoRuleValidationField[],
  ) {
    super(message, code);
  }
}

type RequestOptions = {
  pat: string;
  orgUrl: string;
  method?: "GET" | "POST" | "PATCH";
  contentType?: string;
  /** Sent as JSON with POST (or the given method). Without it the request is a GET. */
  body?: unknown;
  /** Some answers, such as the work item types, are larger than the usual limit. */
  maxBytes?: number;
  /** Whether to follow redirects within the same organization prefix. Defaults to true. */
  allowRedirects?: boolean;
  /** When true, reads HTTP 400 JSON up to ERROR_BODY_MAX_BYTES to extract safe rule field references and flags. */
  readBadRequestRuleFields?: boolean;
};

/**
 * Calls Azure DevOps with the token and returns its JSON. A redirect is only followed within the same organization prefix
 * (when allowed), so the token never reaches another host or organization address. Errors never carry the token.
 */
export async function requestAzure(
  address: string,
  {
    pat,
    orgUrl,
    method,
    contentType,
    body,
    maxBytes = MAX_BYTES,
    allowRedirects = true,
    readBadRequestRuleFields = false,
  }: RequestOptions,
): Promise<unknown> {
  const hasBody = body !== undefined;
  const httpMethod = method ?? (hasBody ? "POST" : "GET");
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const allowedPrefix = `${orgUrl.toLowerCase()}/`;
  let baseOrg: URL;
  let url: URL;
  try {
    baseOrg = new URL(orgUrl);
    url = new URL(address);
  } catch {
    throw fetchFailed();
  }
  if (
    url.origin !== baseOrg.origin ||
    !url.href.toLowerCase().startsWith(allowedPrefix) ||
    url.username ||
    url.password
  ) {
    throw fetchFailed();
  }
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const response = await fetch(url, {
        method: httpMethod,
        redirect: "manual",
        signal,
        cache: "no-store",
        headers: {
          Accept: "application/json",
          ...(hasBody ? { "Content-Type": contentType ?? "application/json" } : {}),
          Authorization: `Basic ${Buffer.from(`:${pat}`).toString("base64")}`,
        },
        body: hasBody ? JSON.stringify(body) : undefined,
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!allowRedirects || !location) {
          throw new AzureResponseError("Could not reach Azure DevOps", "adoFetchFailed", response.status);
        }
        let next: URL;
        try {
          next = new URL(location, url);
        } catch {
          throw new AzureResponseError("Could not reach Azure DevOps", "adoFetchFailed", response.status);
        }
        if (
          next.origin !== url.origin ||
          !next.href.toLowerCase().startsWith(allowedPrefix) ||
          next.username ||
          next.password
        ) {
          throw new AzureResponseError("Could not reach Azure DevOps", "adoFetchFailed", response.status);
        }
        url = next;
        continue;
      }
      // A bad token is answered with 401, or with a sign-in page and status 203.
      if (response.status === 401 || response.status === 403 || response.status === 203) {
        throw new AzureResponseError("Azure DevOps refused the token", "adoAuthFailed", response.status);
      }
      if (response.status === 404) {
        throw new AzureResponseError("The organization or project was not found", "adoNotFound", 404);
      }
      if (response.status === 400 && readBadRequestRuleFields) {
        let ruleFields: AdoRuleValidationField[] = [];
        try {
          const text = await readLimited(response, ERROR_BODY_MAX_BYTES, tooLarge);
          ruleFields = extractRuleValidationFields(JSON.parse(text));
        } catch {
          // Unreadable, oversized or timed out 400 body means no field details; the 400 refusal itself stays definite.
          ruleFields = [];
        }
        throw new AzureResponseError("Could not reach Azure DevOps", "adoFetchFailed", 400, ruleFields);
      }
      if (!response.ok) {
        throw new AzureResponseError("Could not reach Azure DevOps", "adoFetchFailed", response.status);
      }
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

export function dayOf(value: unknown): string | null {
  const time = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? toDateInTimeZone(new Date(time)) : null;
}

export function isValidIsoCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1753 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() + 1 === month &&
    probe.getUTCDate() === day
  );
}

/** Converts a validated YYYY-MM-DD date to a UTC ISO timestamp that `dayOf` reads back as the same calendar day. */
export function isoDateToAdoDateTime(isoDate: string): string {
  return new Date(dayStartsAt(isoDate)).toISOString();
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

/** Reads a single work item fresh from Azure DevOps with all synced fields and rev. */
export async function fetchWorkItem(
  { orgUrl, project, pat }: Pick<AzureDevOpsConfig, "orgUrl" | "project" | "pat">,
  id: number,
  { stateMap = EMPTY_ADO_STATE_MAP, knownStates = [] }: Partial<ResolveContext> = {},
): Promise<WorkItem> {
  const params = new URLSearchParams({
    fields: FIELDS.join(","),
    "api-version": API_VERSION,
  });
  const raw = await requestAzure(`${orgUrl}/_apis/wit/workitems/${id}?${params}`, { pat, orgUrl });
  return toWorkItem(parse(itemSchema, raw), project, { stateMap, knownStates });
}

export type WorkItemStateOption = {
  state: string;
  color?: string;
  category?: string;
};

const workItemTypeDetailSchema = z.object({
  transitions: z
    .record(z.string(), z.array(z.object({ to: z.string() })))
    .nullable()
    .optional(),
  states: z
    .array(
      z.object({
        name: z.string(),
        color: z.string().nullable().optional(),
        category: z.string().nullable().optional(),
      }),
    )
    .nullable()
    .optional(),
});

function fallbackStateOptions(
  workItemType: string | undefined,
  currentState: string,
  knownStates: readonly AdoKnownState[],
): WorkItemStateOption[] {
  if (!workItemType) return [];
  const typeKey = workItemType.trim().toLowerCase();
  const currentKey = currentState.trim().toLowerCase();
  const seen = new Set<string>();
  const options: WorkItemStateOption[] = [];
  for (const entry of knownStates) {
    if (entry.type.trim().toLowerCase() !== typeKey) continue;
    const state = entry.state.trim();
    const key = state.toLowerCase();
    if (!state || key === currentKey || seen.has(key)) continue;
    seen.add(key);
    const color = normalizeStateColor(entry.color);
    options.push({
      state,
      ...(color ? { color } : {}),
      ...(entry.category ? { category: entry.category } : {}),
    });
  }
  return options.sort(compareAdoStates);
}

/**
 * Lists the states a work item can move to from `currentState` using the type's transition table,
 * falling back to the saved known states of that type if transitions are missing or the lookup fails.
 */
export async function fetchWorkItemStateOptions(
  { orgUrl, pat }: Pick<AzureDevOpsConfig, "orgUrl" | "pat">,
  project: string,
  workItemType: string | undefined,
  currentState: string,
  knownStates: readonly AdoKnownState[],
): Promise<{ transitions: WorkItemStateOption[]; currentColor?: string; currentCategory?: string }> {
  if (!workItemType) {
    return { transitions: fallbackStateOptions(workItemType, currentState, knownStates) };
  }
  try {
    const raw = await requestAzure(
      `${orgUrl}/${encodeURIComponent(project)}/_apis/wit/workitemtypes/${encodeURIComponent(workItemType)}?api-version=${API_VERSION}`,
      { pat, orgUrl, maxBytes: WORK_ITEM_TYPES_MAX_BYTES },
    );
    const parsed = parse(workItemTypeDetailSchema, raw);
    const stateMetaByKey = new Map<string, { color?: string; category?: string }>();
    for (const entry of parsed.states ?? []) {
      const key = entry.name.trim().toLowerCase();
      if (!key) continue;
      const color = normalizeStateColor(entry.color);
      const category = textOf(entry.category).slice(0, 64) || undefined;
      stateMetaByKey.set(key, { ...(color ? { color } : {}), ...(category ? { category } : {}) });
    }
    const currentKey = currentState.trim().toLowerCase();
    const currentMeta = stateMetaByKey.get(currentKey);
    const transitionMap = parsed.transitions;
    const transitionEntry = transitionMap
      ? Object.entries(transitionMap).find(([from]) => from.trim().toLowerCase() === currentKey)
      : undefined;
    if (!transitionEntry) {
      return {
        transitions: fallbackStateOptions(workItemType, currentState, knownStates),
        currentColor: currentMeta?.color,
        currentCategory: currentMeta?.category,
      };
    }
    const seen = new Set<string>();
    const options: WorkItemStateOption[] = [];
    for (const target of transitionEntry[1]) {
      const state = target.to.trim().slice(0, 128);
      const key = state.toLowerCase();
      if (!state || key === currentKey || seen.has(key)) continue;
      seen.add(key);
      const fromType = stateMetaByKey.get(key);
      const fromKnown = findKnownState(knownStates, state, workItemType);
      const color = fromType?.color ?? normalizeStateColor(fromKnown?.color);
      const category = fromType?.category ?? (fromKnown?.category || undefined);
      options.push({
        state,
        ...(color ? { color } : {}),
        ...(category ? { category } : {}),
      });
    }
    return {
      transitions: options.sort(compareAdoStates),
      currentColor: currentMeta?.color,
      currentCategory: currentMeta?.category,
    };
  } catch {
    return { transitions: fallbackStateOptions(workItemType, currentState, knownStates) };
  }
}

const workItemFieldsSchema = z.object({
  id: z.number().int().positive(),
  rev: z.number().int().min(0).optional(),
  fields: z.record(z.string(), z.unknown()).optional().default({}),
});

const workItemTypeFieldSchema = z.object({
  name: z.string().nullable().optional(),
  allowedValues: z.array(z.unknown()).nullable().optional(),
});

const orgFieldSchema = z.object({
  name: z.string().nullable().optional(),
  type: z.string().nullable().optional(),
  readOnly: z.boolean().nullable().optional(),
  isIdentity: z.boolean().nullable().optional(),
});

export type WorkItemFieldDefinitionRaw = {
  typeField: z.infer<typeof workItemTypeFieldSchema> | null;
  orgField: z.infer<typeof orgFieldSchema> | null;
};

export type AdoRequiredFieldKind = "number" | "text" | "date" | "list";

export type AdoClassifiedField =
  | {
      fillable: true;
      referenceName: string;
      name: string;
      kind: AdoRequiredFieldKind;
      adoType: "double" | "integer" | "string" | "dateTime";
      allowedValues?: (string | number)[];
    }
  | {
      fillable: false;
      referenceName: string;
      name: string;
    };

function parseAllowedValues(raw: unknown[] | null | undefined): { present: boolean; values?: (string | number)[] } {
  if (!Array.isArray(raw) || raw.length === 0) return { present: false };
  if (raw.length > MAX_ALLOWED_VALUES) return { present: true };
  const values: (string | number)[] = [];
  for (const entry of raw) {
    if (typeof entry === "string") {
      if (entry.trim().length > 0) values.push(entry);
    } else if (typeof entry === "number" && Number.isFinite(entry)) {
      values.push(entry);
    } else {
      return { present: true };
    }
  }
  return values.length > 0 ? { present: true, values } : { present: true };
}

/** Classifies a field definition into a fillable input kind or marks it unsupported. */
export function classifyFieldDefinition(
  referenceName: string,
  { typeField, orgField }: WorkItemFieldDefinitionRaw,
  flags: readonly AdoFieldStatusFlag[] = [],
): AdoClassifiedField {
  const name = textOf(typeField?.name).slice(0, 128) || textOf(orgField?.name).slice(0, 128) || referenceName;
  const unsupported: AdoClassifiedField = { fillable: false, referenceName, name };

  if (referenceName.toLowerCase().startsWith("system.")) return unsupported;
  if (!typeField || !orgField) return unsupported;
  if (orgField.readOnly || orgField.isIdentity) return unsupported;

  const rawType = textOf(orgField.type).toLowerCase();
  const scalarTypeMap: Record<string, "double" | "integer" | "string" | "dateTime"> = {
    double: "double",
    integer: "integer",
    string: "string",
    datetime: "dateTime",
  };
  const picklistTypeMap: Record<string, "double" | "integer" | "string"> = {
    picklistdouble: "double",
    picklistinteger: "integer",
    pickliststring: "string",
  };

  const scalarType = scalarTypeMap[rawType];
  const picklistType = picklistTypeMap[rawType];
  if (!scalarType && !picklistType) return unsupported;

  const allowed = parseAllowedValues(typeField.allowedValues);
  if (allowed.present) {
    if (!allowed.values) return unsupported;
    return {
      fillable: true,
      referenceName,
      name,
      kind: "list",
      adoType: scalarType ?? picklistType!,
      allowedValues: allowed.values,
    };
  }

  if (picklistType || flags.includes("limitedToValues")) return unsupported;

  if (scalarType === "double" || scalarType === "integer") {
    return { fillable: true, referenceName, name, kind: "number", adoType: scalarType };
  }
  if (scalarType === "string") {
    return { fillable: true, referenceName, name, kind: "text", adoType: "string" };
  }
  return { fillable: true, referenceName, name, kind: "date", adoType: "dateTime" };
}

export function findFieldValue(fields: Record<string, unknown>, referenceName: string): unknown {
  if (referenceName in fields) return fields[referenceName];
  const lower = referenceName.toLowerCase();
  for (const [key, value] of Object.entries(fields)) {
    if (key.toLowerCase() === lower) return value;
  }
  return undefined;
}

export function isRawFieldValueEmpty(rawValue: unknown): boolean {
  return rawValue === undefined || rawValue === null || (typeof rawValue === "string" && rawValue.trim() === "");
}

export function extractCurrentFieldValue(
  definition: Extract<AdoClassifiedField, { fillable: true }>,
  rawValue: unknown,
): string | number | undefined {
  if (rawValue === undefined || rawValue === null) return undefined;
  if (definition.kind === "number") {
    if (typeof rawValue === "number" && Number.isFinite(rawValue)) return rawValue;
    if (typeof rawValue === "string" && rawValue.trim() !== "") {
      const parsed = Number(rawValue);
      if (Number.isFinite(parsed)) return parsed;
    }
    return undefined;
  }
  if (definition.kind === "date") {
    return dayOf(rawValue) ?? undefined;
  }
  if (definition.kind === "text") {
    if (typeof rawValue !== "string") return undefined;
    const trimmed = rawValue.trim();
    return trimmed.length > 0 ? trimmed.slice(0, MAX_TEXT_FIELD_LENGTH) : undefined;
  }
  if (typeof rawValue === "string") {
    return rawValue.trim().length > 0 ? rawValue : undefined;
  }
  if (typeof rawValue === "number" && Number.isFinite(rawValue)) {
    return rawValue;
  }
  return undefined;
}

/** Validates a browser-submitted field value against its freshly loaded ADO definition and returns the PATCH value. */
export function validateSubmittedFieldValue(
  definition: Extract<AdoClassifiedField, { fillable: true }>,
  value: string | number,
): string | number {
  if (typeof value === "string" && value.trim().length === 0) throw fieldInvalid();

  if (definition.kind === "list") {
    const allowed = definition.allowedValues ?? [];
    if (!allowed.includes(value)) throw fieldInvalid();
    if (typeof value === "number") {
      if (!Number.isFinite(value)) throw fieldInvalid();
      if (definition.adoType === "integer" && !Number.isInteger(value)) throw fieldInvalid();
    }
    return value;
  }

  if (definition.kind === "number") {
    if (typeof value !== "number" || !Number.isFinite(value)) throw fieldInvalid();
    if (definition.adoType === "integer" && !Number.isInteger(value)) throw fieldInvalid();
    return value;
  }

  if (definition.kind === "text") {
    if (typeof value !== "string") throw fieldInvalid();
    const trimmed = value.trim();
    if (trimmed.length === 0 || value.length > MAX_TEXT_FIELD_LENGTH) throw fieldInvalid();
    return trimmed;
  }

  if (typeof value !== "string" || !isValidIsoCalendarDate(value)) throw fieldInvalid();
  return isoDateToAdoDateTime(value);
}

/** A definition that Azure DevOps does not know (404) is null. Any other failure is thrown, so the user can try again. */
async function nullIfNotFound<T>(lookup: Promise<T>): Promise<T | null> {
  try {
    return await lookup;
  } catch (error) {
    if (error instanceof AzureResponseError && error.httpStatus === 404) return null;
    throw error;
  }
}

/** Looks up both the work item type field metadata and organization field definition in parallel. */
export async function fetchWorkItemFieldDefinition(
  { orgUrl, pat }: Pick<AzureDevOpsConfig, "orgUrl" | "pat">,
  project: string,
  workItemType: string | undefined,
  referenceName: string,
): Promise<WorkItemFieldDefinitionRaw> {
  if (!isValidFieldReferenceName(referenceName)) throw fieldInvalid();
  const encodedRef = encodeURIComponent(referenceName);
  const typeFieldLookup = workItemType
    ? nullIfNotFound(
        requestAzure(
          `${orgUrl}/${encodeURIComponent(project)}/_apis/wit/workitemtypes/${encodeURIComponent(workItemType)}/fields/${encodedRef}?$expand=all&api-version=${API_VERSION}`,
          { pat, orgUrl },
        ).then((raw) => parse(workItemTypeFieldSchema, raw)),
      )
    : null;
  const orgFieldLookup = nullIfNotFound(
    requestAzure(`${orgUrl}/_apis/wit/fields/${encodedRef}?api-version=${API_VERSION}`, { pat, orgUrl }).then((raw) =>
      parse(orgFieldSchema, raw),
    ),
  );
  const [typeField, orgField] = await Promise.all([typeFieldLookup, orgFieldLookup]);
  return { typeField, orgField };
}

/** Reads the requested field values and current rev for a single work item. */
export async function fetchWorkItemFields(
  { orgUrl, pat }: Pick<AzureDevOpsConfig, "orgUrl" | "pat">,
  id: number,
  referenceNames: readonly string[],
): Promise<{ rev?: number; fields: Record<string, unknown> }> {
  for (const ref of referenceNames) {
    if (!isValidFieldReferenceName(ref)) throw fieldInvalid();
  }
  const params = new URLSearchParams({
    fields: referenceNames.join(","),
    "api-version": API_VERSION,
  });
  const raw = await requestAzure(`${orgUrl}/_apis/wit/workitems/${id}?${params}`, { pat, orgUrl });
  const parsed = parse(workItemFieldsSchema, raw);
  return { rev: parsed.rev, fields: parsed.fields };
}

export type WorkItemFieldPatch = {
  referenceName: string;
  value: string | number;
};

export type PatchWorkItemStateResult =
  | { ok: true; item: WorkItem }
  /** `rejected`: definite refusal (400/409/412). `fieldErrors` holds safe field references/flags from HTTP 400 only. */
  | { ok: false; reason: "rejected"; fieldErrors: AdoRuleValidationField[] }
  /** `unconfirmed`: no usable answer arrived, so the change may or may not have been saved. */
  | { ok: false; reason: "unconfirmed" };

/**
 * Patches optional field values and System.State guarded by a /rev test. Never sends bypassRules and refuses every redirect.
 */
export async function patchWorkItemState(
  { orgUrl, project, pat }: Pick<AzureDevOpsConfig, "orgUrl" | "project" | "pat">,
  id: number,
  rev: number,
  state: string,
  {
    stateMap = EMPTY_ADO_STATE_MAP,
    knownStates = [],
    fields = [],
  }: Partial<ResolveContext> & { fields?: readonly WorkItemFieldPatch[] } = {},
): Promise<PatchWorkItemStateResult> {
  for (const field of fields) {
    if (!isValidFieldReferenceName(field.referenceName)) throw fieldInvalid();
  }
  try {
    const raw = await requestAzure(`${orgUrl}/_apis/wit/workitems/${id}?api-version=${API_VERSION}`, {
      pat,
      orgUrl,
      method: "PATCH",
      contentType: "application/json-patch+json",
      allowRedirects: false,
      readBadRequestRuleFields: true,
      body: [
        { op: "test", path: "/rev", value: rev },
        ...fields.map((field) => ({
          op: "add",
          path: `/fields/${field.referenceName}`,
          value: field.value,
        })),
        { op: "add", path: "/fields/System.State", value: state },
      ],
    });
    return { ok: true, item: toWorkItem(parse(itemSchema, raw), project, { stateMap, knownStates }) };
  } catch (error) {
    // A timeout, a dropped connection, a server error or an unreadable answer does not say whether the change was saved.
    if (!(error instanceof AzureResponseError) || error.httpStatus >= 500) {
      return { ok: false, reason: "unconfirmed" };
    }
    if (error.httpStatus === 401 || error.httpStatus === 403 || error.httpStatus === 203) {
      throw writeForbidden();
    }
    if (error.httpStatus === 400 || error.httpStatus === 409 || error.httpStatus === 412) {
      return { ok: false, reason: "rejected", fieldErrors: error.ruleFields ?? [] };
    }
    throw error;
  }
}
