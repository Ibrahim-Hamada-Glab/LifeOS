import { z } from "zod";
import { TASK_STATUSES } from "@/db/schema";
import { EMPTY_ADO_STATE_MAP } from "@/lib/ado-states";

/** Standard Azure DevOps state categories, in display order. */
export const ADO_STATE_CATEGORIES = ["Proposed", "InProgress", "Resolved", "Completed", "Removed"] as const;

/** How long discovered work item states are reused before re-querying ADO. */
export const KNOWN_STATES_TTL_MS = 24 * 60 * 60 * 1000;

const MAX_STATE_NAME = 128;
const MAX_STATE_ENTRIES = 500;
const MAX_TYPE_ENTRIES = 100;

export const adoStateNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_STATE_NAME)
  .refine((value) => !/[\r\n\0]/.test(value), "Invalid state name");

const stateNameSchema = adoStateNameSchema;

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

export type AdoProjectScope = { organization: string; project: string };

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
