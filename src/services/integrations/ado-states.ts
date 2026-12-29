import { z } from "zod";
import { TASK_STATUSES } from "@/db/schema";

export type TaskStatus = (typeof TASK_STATUSES)[number];

/** Standard Azure DevOps state categories, in display order. */
export const ADO_STATE_CATEGORIES = ["Proposed", "InProgress", "Resolved", "Completed", "Removed"] as const;

/** Shown for a linked work item that was deleted, or that the token can no longer see. */
export const REMOVED_STATE = "Removed";

/** How long discovered work item states are reused before re-querying ADO. */
export const KNOWN_STATES_TTL_MS = 24 * 60 * 60 * 1000;

const MAX_STATE_NAME = 128;
const MAX_STATE_ENTRIES = 500;
const MAX_TYPE_ENTRIES = 100;

const stateNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_STATE_NAME)
  .refine((value) => !/[\r\n\0]/.test(value), "Invalid state name");

const statusEnum = z.enum(TASK_STATUSES);

const stateRecordSchema = z
  .record(stateNameSchema, statusEnum)
  .refine((record) => Object.keys(record).length <= MAX_STATE_ENTRIES, "Too many state overrides");

export const adoStateMapSchema = z.strictObject({
  byName: stateRecordSchema,
  byType: z
    .record(stateNameSchema, stateRecordSchema)
    .refine((record) => Object.keys(record).length <= MAX_TYPE_ENTRIES, "Too many work item types"),
});
export type AdoStateMap = z.infer<typeof adoStateMapSchema>;

export const adoExcludedStatesSchema = z
  .array(stateNameSchema)
  .max(MAX_STATE_ENTRIES)
  .transform((names) => {
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const name of names) {
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(name);
    }
    return unique;
  });

export const adoStateSettingsSchema = z.strictObject({
  stateMap: adoStateMapSchema,
  excludedStates: adoExcludedStatesSchema,
});
export type AdoStateSettingsInput = z.infer<typeof adoStateSettingsSchema>;

export const adoKnownStateSchema = z.strictObject({
  type: z.string().min(1).max(MAX_STATE_NAME),
  state: z.string().min(1).max(MAX_STATE_NAME),
  category: z.string().max(64),
  color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
});
export type AdoKnownState = z.infer<typeof adoKnownStateSchema>;

export const adoKnownStatesSchema = z.strictObject({
  fetchedAt: z.iso.datetime(),
  states: z.array(adoKnownStateSchema),
  organization: z.string().optional(),
  project: z.string().optional(),
});
export type AdoKnownStates = z.infer<typeof adoKnownStatesSchema>;

const scopedStateMapSchema = adoStateMapSchema.extend({
  organization: z.string().min(1),
  project: z.string().min(1),
});

const scopedExcludedStatesSchema = z.strictObject({
  organization: z.string().min(1),
  project: z.string().min(1),
  states: adoExcludedStatesSchema,
});

export const EMPTY_ADO_STATE_MAP: AdoStateMap = { byName: {}, byType: {} };

export type AdoProjectScope = { organization: string; project: string };

const TODO_STATES = new Set(["new", "to do", "proposed", "approved", "open", "ready", "backlog"]);
const DONE_STATES = new Set(["closed", "done", "completed", "removed"]);
const DEFAULT_WIQL_DONE_STATES = ["Closed", "Done", "Removed"] as const;

export const isDoneState = (state: string) => DONE_STATES.has(state.trim().toLowerCase());

/** Projects can add their own states. One that is neither new nor finished counts as being worked on. */
export function fallbackStatusOf(state: string): TaskStatus {
  const name = state.trim().toLowerCase();
  if (DONE_STATES.has(name)) return "done";
  return TODO_STATES.has(name) ? "todo" : "in_progress";
}

/** ADO sends hex colors without `#`. Only strict `#rrggbb` values are kept. */
export function normalizeStateColor(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const hex = value.trim().replace(/^#+/, "");
  return /^[0-9a-f]{6}$/i.test(hex) ? `#${hex.toLowerCase()}` : undefined;
}

export function isFinishedCategory(category: string | undefined): boolean {
  const key = category?.trim().toLowerCase();
  return key === "completed" || key === "removed";
}

export function statusFromCategory(category: string | undefined): TaskStatus | undefined {
  switch (category?.trim().toLowerCase()) {
    case "proposed":
      return "todo";
    case "inprogress":
    case "resolved":
      return "in_progress";
    case "completed":
    case "removed":
      return "done";
    default:
      return undefined;
  }
}

export function categoryRank(category: string | undefined): number {
  switch (category?.trim().toLowerCase()) {
    case "proposed":
      return 0;
    case "inprogress":
      return 1;
    case "resolved":
      return 2;
    case "completed":
      return 3;
    case "removed":
      return 4;
    default:
      return 5;
  }
}

function findIgnoreCase<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  if (!record) return undefined;
  if (Object.hasOwn(record, key)) return record[key];
  const lower = key.toLowerCase();
  for (const [entryKey, value] of Object.entries(record)) {
    if (entryKey.toLowerCase() === lower) return value;
  }
  return undefined;
}

/** Finds the known state entry for a type and state, or falls back when every type agrees on the category. */
export function findKnownState(
  knownStates: readonly AdoKnownState[],
  state: string,
  workItemType?: string,
): AdoKnownState | undefined {
  const stateKey = state.trim().toLowerCase();
  const typeKey = workItemType?.trim().toLowerCase();
  if (typeKey) {
    const exact = knownStates.find(
      (entry) => entry.type.toLowerCase() === typeKey && entry.state.toLowerCase() === stateKey,
    );
    if (exact) return exact;
  }
  const matches = knownStates.filter((entry) => entry.state.toLowerCase() === stateKey);
  if (matches.length === 0) return undefined;
  const categories = new Set(matches.map((entry) => entry.category.toLowerCase()));
  return categories.size === 1 ? matches[0] : undefined;
}

/** Status lookup order: type override, name override, category for that type, today's name rules. */
export function resolveTaskStatus(
  state: string,
  workItemType: string | undefined,
  stateMap: AdoStateMap,
  knownStates: readonly AdoKnownState[],
  fallbackCategory?: string,
): TaskStatus {
  const stateName = state.trim();
  const typeName = workItemType?.trim();
  if (typeName) {
    const typeOverrides = findIgnoreCase(stateMap.byType, typeName);
    const overridden = findIgnoreCase(typeOverrides, stateName);
    if (overridden) return overridden;
  }
  const byName = findIgnoreCase(stateMap.byName, stateName);
  if (byName) return byName;

  const category = findKnownState(knownStates, stateName, typeName)?.category || fallbackCategory;
  const byCategory = statusFromCategory(category);
  if (byCategory) return byCategory;

  return fallbackStatusOf(stateName);
}

/** Finished means category Completed or Removed for the item's type, or our own REMOVED_STATE. */
export function isFinishedState(
  state: string,
  workItemType: string | undefined,
  knownStates: readonly AdoKnownState[],
  fallbackCategory?: string,
): boolean {
  const stateName = state.trim();
  if (stateName.toLowerCase() === REMOVED_STATE.toLowerCase()) return true;
  const category = findKnownState(knownStates, stateName, workItemType)?.category || fallbackCategory;
  if (category) return isFinishedCategory(category);
  return isDoneState(stateName);
}

/**
 * State names to omit in WIQL NOT IN: user-excluded states plus states that are finished in every type that has them.
 * States finished in only some types stay out of NOT IN and are filtered after fetching by type and state.
 */
export function wiqlExcludedStates(
  knownStates: readonly AdoKnownState[],
  excludedStates: readonly string[],
): string[] {
  const byKey = new Map<string, string>();
  const add = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (!byKey.has(key)) byKey.set(key, trimmed);
  };

  for (const name of excludedStates) add(name);

  if (knownStates.length === 0) {
    for (const name of DEFAULT_WIQL_DONE_STATES) add(name);
  } else {
    const grouped = new Map<string, { display: string; allFinished: boolean }>();
    for (const entry of knownStates) {
      const key = entry.state.toLowerCase();
      const finished = isFinishedCategory(entry.category);
      const current = grouped.get(key);
      if (!current) {
        grouped.set(key, { display: entry.state, allFinished: finished });
      } else if (!finished) {
        current.allFinished = false;
      }
    }
    for (const { display, allFinished } of grouped.values()) {
      if (allFinished) add(display);
    }
  }

  return [...byKey.values()];
}

export const escapeWiqlString = (value: string) => value.replaceAll("'", "''");

export function sprintNameOf(iterationPath: string | undefined): string | null {
  if (!iterationPath) return null;
  const parts = iterationPath
    .split("\\")
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.at(-1) ?? null;
}

export function compareAdoStates(
  a: { state: string; category?: string },
  b: { state: string; category?: string },
): number {
  const diff = categoryRank(a.category) - categoryRank(b.category);
  return diff !== 0 ? diff : a.state.localeCompare(b.state);
}

const sameScope = (a: AdoProjectScope, b: AdoProjectScope) =>
  a.organization.toLowerCase() === b.organization.toLowerCase() &&
  a.project.trim().toLowerCase() === b.project.trim().toLowerCase();

function parseJson(raw: string | undefined): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function parseStoredStateMap(raw: string | undefined, scope: AdoProjectScope): AdoStateMap {
  const parsed = scopedStateMapSchema.safeParse(parseJson(raw));
  if (!parsed.success || !sameScope(parsed.data, scope)) return EMPTY_ADO_STATE_MAP;
  return { byName: parsed.data.byName, byType: parsed.data.byType };
}

export function parseStoredExcludedStates(raw: string | undefined, scope: AdoProjectScope): string[] {
  const parsed = scopedExcludedStatesSchema.safeParse(parseJson(raw));
  if (!parsed.success || !sameScope(parsed.data, scope)) return [];
  return parsed.data.states;
}

export function parseStoredKnownStates(raw: string | undefined, scope: AdoProjectScope): AdoKnownStates | null {
  const parsed = adoKnownStatesSchema.safeParse(parseJson(raw));
  if (!parsed.success) return null;
  const { organization, project } = parsed.data;
  if (organization && project && !sameScope({ organization, project }, scope)) return null;
  return parsed.data;
}

export function isKnownStatesFresh(knownStates: AdoKnownStates | null, nowMs = Date.now()): boolean {
  if (!knownStates) return false;
  const fetchedMs = Date.parse(knownStates.fetchedAt);
  return Number.isFinite(fetchedMs) && nowMs - fetchedMs < KNOWN_STATES_TTL_MS;
}

export function serializeScopedStateMap(scope: AdoProjectScope, stateMap: AdoStateMap): string {
  return JSON.stringify({ organization: scope.organization, project: scope.project, ...stateMap });
}

export function serializeScopedExcludedStates(scope: AdoProjectScope, states: readonly string[]): string {
  return JSON.stringify({ organization: scope.organization, project: scope.project, states });
}
