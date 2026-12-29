"use client";

import { ChevronDown, ChevronRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "@/i18n/error-text";
import { compareAdoStates, isFinishedCategory, resolveTaskStatus, type TaskStatus } from "@/lib/ado-states";
import { apiFetch } from "@/lib/client-api";
import type { AdoKnownState, AdoStateMap } from "@/services/integrations/ado-states";
import type { PublicIntegrationSettings } from "@/services/integrations/config";

const BUTTON =
  "shrink-0 rounded-lg border border-line px-3 py-1.5 text-sm font-medium hover:bg-bg disabled:cursor-not-allowed disabled:opacity-60";
const SELECT = "rounded-lg border border-line bg-bg px-2 py-1 text-xs text-fg";
const SETTINGS_PATH = "/api/integrations/settings";

type StateGroup = {
  key: string;
  state: string;
  entries: AdoKnownState[];
  category?: string;
  color?: string;
  hasMixedCategories: boolean;
  isAlwaysFinished: boolean;
};

function findKey(record: Record<string, unknown>, target: string): string | undefined {
  const lower = target.toLowerCase();
  return Object.keys(record).find((key) => key.toLowerCase() === lower);
}

function getByName(map: AdoStateMap, state: string): TaskStatus | undefined {
  const key = findKey(map.byName, state);
  return key ? map.byName[key] : undefined;
}

function getByType(map: AdoStateMap, type: string, state: string): TaskStatus | undefined {
  const typeKey = findKey(map.byType, type);
  if (!typeKey) return undefined;
  const stateKey = findKey(map.byType[typeKey], state);
  return stateKey ? map.byType[typeKey][stateKey] : undefined;
}

export function AdoStatesTable({
  knownStates,
  initialStateMap,
  initialExcludedStates,
  onSettings,
}: {
  knownStates: readonly AdoKnownState[];
  initialStateMap: AdoStateMap;
  initialExcludedStates: readonly string[];
  onSettings: (settings: PublicIntegrationSettings) => void;
}) {
  const { t } = useTranslation(["settings", "common", "errors"]);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [stateMap, setStateMap] = useState<AdoStateMap>(initialStateMap);
  const [excluded, setExcluded] = useState<string[]>([...initialExcludedStates]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Compared by content: every sync or save on this page sends new objects, which must not drop unsaved edits.
  const savedKey = JSON.stringify([initialStateMap, initialExcludedStates]);
  useEffect(() => {
    setStateMap(initialStateMap);
    setExcluded([...initialExcludedStates]);
  }, [savedKey]);

  const groups = useMemo<StateGroup[]>(() => {
    const byKey = new Map<string, AdoKnownState[]>();
    for (const entry of knownStates) {
      const key = entry.state.toLowerCase();
      const list = byKey.get(key) ?? [];
      list.push(entry);
      byKey.set(key, list);
    }
    return [...byKey.entries()]
      .map(([key, entries]) => {
        const sortedEntries = [...entries].sort((a, b) => a.type.localeCompare(b.type));
        const categories = new Set(sortedEntries.map((entry) => entry.category.toLowerCase()));
        const hasMixedCategories = categories.size > 1;
        const isAlwaysFinished = sortedEntries.every((entry) => isFinishedCategory(entry.category));
        return {
          key,
          state: sortedEntries[0].state,
          entries: sortedEntries,
          category: hasMixedCategories ? undefined : sortedEntries[0].category,
          color: sortedEntries.find((entry) => entry.color)?.color,
          hasMixedCategories,
          isAlwaysFinished,
        };
      })
      .sort(compareAdoStates);
  }, [knownStates]);

  const excludedSet = useMemo(() => new Set(excluded.map((name) => name.toLowerCase())), [excluded]);

  function setNameOverride(state: string, next: TaskStatus | "", defaultStatus?: TaskStatus) {
    setStateMap((prev) => {
      const byName = { ...prev.byName };
      const existing = findKey(byName, state);
      if (existing) delete byName[existing];
      if (next && next !== defaultStatus) byName[state] = next;
      return { ...prev, byName };
    });
  }

  function setTypeOverride(type: string, state: string, next: TaskStatus | "") {
    setStateMap((prev) => {
      const byType = { ...prev.byType };
      const existingTypeKey = findKey(byType, type);
      const typeRecord = { ...(existingTypeKey ? byType[existingTypeKey] : {}) };
      if (existingTypeKey) delete byType[existingTypeKey];
      const existingStateKey = findKey(typeRecord, state);
      if (existingStateKey) delete typeRecord[existingStateKey];
      if (next) typeRecord[state] = next;
      if (Object.keys(typeRecord).length > 0) byType[type] = typeRecord;
      return { ...prev, byType };
    });
  }

  function toggleExcluded(state: string, checked: boolean) {
    const lower = state.toLowerCase();
    setExcluded((prev) => {
      const filtered = prev.filter((name) => name.toLowerCase() !== lower);
      return checked ? [...filtered, state] : filtered;
    });
  }

  async function handleSave() {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const updated = await apiFetch<PublicIntegrationSettings>(SETTINGS_PATH, {
        method: "PATCH",
        body: { azureDevOpsStates: { stateMap, excludedStates: excluded } },
      });
      onSettings(updated);
      setStatus(t("integrations.azureDevOps.statesSaved"));
      router.refresh();
    } catch (cause) {
      setError(errorText(t, cause, t("errors:unexpected")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-line bg-bg/40">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-start text-sm font-medium hover:bg-bg/70"
      >
        <span className="flex items-center gap-2">
          {open ? (
            <ChevronDown className="size-4 shrink-0 text-muted" aria-hidden="true" />
          ) : (
            <ChevronRight className="size-4 shrink-0 text-muted rtl:rotate-180" aria-hidden="true" />
          )}
          <span>{t("integrations.azureDevOps.statesTitle")}</span>
        </span>
        {groups.length > 0 && <span className="text-xs text-muted">{groups.length}</span>}
      </button>

      {open && (
        <div className="space-y-3 border-t border-line px-3 py-3">
          {groups.length === 0 ? (
            <p className="text-xs text-muted">{t("integrations.azureDevOps.statesEmpty")}</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-start text-xs">
                  <thead>
                    <tr className="border-b border-line text-muted">
                      <th scope="col" className="pb-2 pe-3 text-start font-medium">
                        {t("integrations.azureDevOps.stateColumn")}
                      </th>
                      <th scope="col" className="pb-2 pe-3 text-start font-medium">
                        {t("integrations.azureDevOps.statusColumn")}
                      </th>
                      <th scope="col" className="pb-2 text-start font-medium">
                        {t("integrations.azureDevOps.excludeColumn")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/70">
                    {groups.map((group) => {
                      const isExpanded = Boolean(expanded[group.key]);
                      const nameOverride = getByName(stateMap, group.state);
                      const defaultStatus = group.hasMixedCategories
                        ? undefined
                        : resolveTaskStatus(group.state, group.entries[0].type, { byName: {}, byType: {} }, knownStates);
                      const selectValue = group.hasMixedCategories
                        ? (nameOverride ?? "")
                        : (nameOverride ?? defaultStatus ?? "in_progress");

                      return (
                        <Fragment key={group.key}>
                          <tr>
                            <td className="py-2 pe-3">
                              <div className="flex items-center gap-2">
                                {group.color && (
                                  <span
                                    className="size-2.5 shrink-0 rounded-full"
                                    style={{ backgroundColor: group.color }}
                                    aria-hidden="true"
                                  />
                                )}
                                <span dir="auto" className="font-medium text-fg">
                                  {group.state}
                                </span>
                                {group.hasMixedCategories && (
                                  <button
                                    type="button"
                                    aria-expanded={isExpanded}
                                    onClick={() =>
                                      setExpanded((prev) => ({ ...prev, [group.key]: !prev[group.key] }))
                                    }
                                    className="ms-1 inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-accent-fg hover:bg-accent/10"
                                  >
                                    {isExpanded ? (
                                      <ChevronDown className="size-3" aria-hidden="true" />
                                    ) : (
                                      <ChevronRight className="size-3 rtl:rotate-180" aria-hidden="true" />
                                    )}
                                    <span>{t("integrations.azureDevOps.perType")}</span>
                                  </button>
                                )}
                              </div>
                            </td>
                            <td className="py-2 pe-3">
                              <select
                                aria-label={t("integrations.azureDevOps.statusForState", { state: group.state })}
                                value={selectValue}
                                disabled={busy}
                                onChange={(event) =>
                                  setNameOverride(
                                    group.state,
                                    event.target.value as TaskStatus | "",
                                    defaultStatus,
                                  )
                                }
                                className={SELECT}
                              >
                                {group.hasMixedCategories && (
                                  <option value="">{t("integrations.azureDevOps.byTypeDefault")}</option>
                                )}
                                <option value="todo">{t("common:status.todo")}</option>
                                <option value="in_progress">{t("common:status.in_progress")}</option>
                                <option value="done">{t("common:status.done")}</option>
                              </select>
                            </td>
                            <td className="py-2">
                              <label className="inline-flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={group.isAlwaysFinished || excludedSet.has(group.key)}
                                  disabled={busy || group.isAlwaysFinished}
                                  onChange={(event) => toggleExcluded(group.state, event.target.checked)}
                                />
                                <span className="sr-only">
                                  {t("integrations.azureDevOps.excludeForState", { state: group.state })}
                                </span>
                              </label>
                            </td>
                          </tr>
                          {group.hasMixedCategories &&
                            isExpanded &&
                            group.entries.map((entry) => {
                              const typeOverride = getByType(stateMap, entry.type, group.state);
                              const inherited = resolveTaskStatus(
                                group.state,
                                entry.type,
                                { byName: stateMap.byName, byType: {} },
                                knownStates,
                              );
                              return (
                                <tr key={`${group.key}:${entry.type}`} className="bg-surface/60">
                                  <td className="py-1.5 pe-3 ps-6">
                                    <div className="flex items-center gap-2">
                                      {entry.color && (
                                        <span
                                          className="size-2 shrink-0 rounded-full"
                                          style={{ backgroundColor: entry.color }}
                                          aria-hidden="true"
                                        />
                                      )}
                                      <span dir="auto" className="text-fg">
                                        {entry.type}
                                      </span>
                                      {entry.category && (
                                        <span dir="ltr" className="text-[11px] text-muted">
                                          ({entry.category})
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-1.5 pe-3">
                                    <select
                                      aria-label={t("integrations.azureDevOps.statusForTypeState", {
                                        type: entry.type,
                                        state: group.state,
                                      })}
                                      value={typeOverride ?? ""}
                                      disabled={busy}
                                      onChange={(event) =>
                                        setTypeOverride(
                                          entry.type,
                                          group.state,
                                          event.target.value as TaskStatus | "",
                                        )
                                      }
                                      className={SELECT}
                                    >
                                      <option value="">
                                        {t("integrations.azureDevOps.inheritStatus", {
                                          status: t(`common:status.${inherited}`),
                                        })}
                                      </option>
                                      <option value="todo">{t("common:status.todo")}</option>
                                      <option value="in_progress">{t("common:status.in_progress")}</option>
                                      <option value="done">{t("common:status.done")}</option>
                                    </select>
                                  </td>
                                  <td className="py-1.5" />
                                </tr>
                              );
                            })}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button type="button" className={BUTTON} disabled={busy} onClick={() => void handleSave()}>
                  {t("integrations.azureDevOps.saveStates")}
                </button>
                {status && (
                  <p role="status" className="text-xs">
                    {status}
                  </p>
                )}
                {error && (
                  <p role="alert" className="text-xs text-red-700 dark:text-red-400">
                    <bdi>{error}</bdi>
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
