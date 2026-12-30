"use client";

import { ExternalLink, Loader2 } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { AdoRequiredField, AdoUnsupportedField } from "@/services/integrations/work-items";

export type FormFieldEntry = Omit<AdoRequiredField, "problem"> & {
  problem: "required" | "invalid" | null;
};

export type RequiredFieldsDialogState = {
  rev: number;
  state: string;
  url: string;
  fields: FormFieldEntry[];
  values: Record<string, string>;
  unsupported: AdoUnsupportedField[];
  /** Increments on each fields_required response to drive focus transitions. */
  version: number;
};

export type SubmittedFieldValue = {
  referenceName: string;
  value: string | number;
};

/** The position of a value in a list. ADO can send choices as text ("2") and the item's own value as a number (2). */
function indexOfOption(options: readonly (string | number)[] | undefined, value: string | number): number {
  return (options ?? []).findIndex((option) => String(option) === String(value));
}

function initialFieldInputValue(field: AdoRequiredField): string {
  if (field.currentValue === undefined) return "";
  if (field.kind === "list") {
    const index = indexOfOption(field.allowedValues, field.currentValue);
    return index >= 0 ? String(index) : "";
  }
  return String(field.currentValue);
}

/**
 * Merges a new `fields_required` answer into any existing form state, keeping all earlier
 * fields and user-typed values while adding newly named fields and updating problems.
 */
export function mergeRequiredFields(
  prev: RequiredFieldsDialogState | null,
  next: {
    rev: number;
    state: string;
    url: string;
    fields: AdoRequiredField[];
    unsupported: AdoUnsupportedField[];
  },
): RequiredFieldsDialogState {
  if (!prev || prev.state.trim().toLowerCase() !== next.state.trim().toLowerCase()) {
    const values: Record<string, string> = {};
    for (const field of next.fields) {
      values[field.referenceName] = initialFieldInputValue(field);
    }
    return {
      rev: next.rev,
      state: next.state,
      url: next.url,
      fields: next.fields,
      values,
      unsupported: next.unsupported,
      version: 1,
    };
  }

  const incomingByKey = new Map<string, AdoRequiredField>();
  for (const field of next.fields) {
    incomingByKey.set(field.referenceName.toLowerCase(), field);
  }

  const mergedFields: FormFieldEntry[] = [];
  const mergedValues: Record<string, string> = {};
  const seenKeys = new Set<string>();

  for (const existing of prev.fields) {
    const key = existing.referenceName.toLowerCase();
    seenKeys.add(key);
    const incoming = incomingByKey.get(key);
    const prevRaw = prev.values[existing.referenceName] ?? "";

    if (incoming) {
      mergedFields.push(incoming);
      if (existing.kind === "list" && incoming.kind === "list") {
        const prevChosen = prevRaw !== "" ? existing.allowedValues?.[Number(prevRaw)] : undefined;
        const nextIdx = prevChosen !== undefined ? indexOfOption(incoming.allowedValues, prevChosen) : -1;
        mergedValues[incoming.referenceName] = nextIdx >= 0 ? String(nextIdx) : "";
      } else {
        mergedValues[incoming.referenceName] = prevRaw;
      }
    } else {
      mergedFields.push({ ...existing, problem: null });
      mergedValues[existing.referenceName] = prevRaw;
    }
  }

  for (const incoming of next.fields) {
    const key = incoming.referenceName.toLowerCase();
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    mergedFields.push(incoming);
    mergedValues[incoming.referenceName] = initialFieldInputValue(incoming);
  }

  return {
    rev: next.rev,
    state: next.state,
    url: next.url,
    fields: mergedFields,
    values: mergedValues,
    unsupported: next.unsupported,
    version: prev.version + 1,
  };
}

export function AdoRequiredFieldsForm({
  workItemNumber,
  state,
  saving,
  saveError,
  onValueChange,
  onSubmit,
  onCancel,
}: {
  workItemNumber: string;
  state: RequiredFieldsDialogState;
  saving: boolean;
  saveError: string | null;
  onValueChange: (referenceName: string, value: string) => void;
  onSubmit: (fields: SubmittedFieldValue[]) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation(["tasks"]);
  const formId = useId();
  const controlRefs = useRef<Map<string, HTMLInputElement | HTMLSelectElement>>(new Map());
  const fallbackFocusRef = useRef<HTMLAnchorElement | HTMLButtonElement | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  const [localProblems, setLocalProblems] = useState<Record<string, "required" | "invalid">>({});

  // Clear local client validation errors and move focus when the form opens or a second refusal arrives.
  useEffect(() => {
    setLocalProblems({});
    const current = stateRef.current;
    if (current.unsupported.length > 0) {
      fallbackFocusRef.current?.focus();
      return;
    }
    const targetField =
      current.version === 1
        ? current.fields[0]
        : current.fields.find((field) => field.problem !== null) ?? current.fields[0];
    if (targetField) {
      controlRefs.current.get(targetField.referenceName)?.focus();
    } else {
      fallbackFocusRef.current?.focus();
    }
  }, [state.version]);

  function handleChange(referenceName: string, nextValue: string) {
    if (saving) return;
    onValueChange(referenceName, nextValue);
    setLocalProblems((prev) => {
      if (!(referenceName in prev)) return prev;
      const copy = { ...prev };
      delete copy[referenceName];
      return copy;
    });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || state.unsupported.length > 0) return;

    const nextProblems: Record<string, "required" | "invalid"> = {};
    const payload: SubmittedFieldValue[] = [];

    for (const field of state.fields) {
      const raw = state.values[field.referenceName] ?? "";
      if (field.kind === "number") {
        const trimmed = raw.trim();
        if (!trimmed) {
          nextProblems[field.referenceName] = "required";
          continue;
        }
        const parsed = Number(trimmed);
        if (!Number.isFinite(parsed)) {
          nextProblems[field.referenceName] = "invalid";
          continue;
        }
        payload.push({ referenceName: field.referenceName, value: parsed });
      } else if (field.kind === "text") {
        const trimmed = raw.trim();
        if (!trimmed) {
          nextProblems[field.referenceName] = "required";
          continue;
        }
        if (raw.length > 255) {
          nextProblems[field.referenceName] = "invalid";
          continue;
        }
        payload.push({ referenceName: field.referenceName, value: trimmed });
      } else if (field.kind === "date") {
        const trimmed = raw.trim();
        if (!trimmed) {
          nextProblems[field.referenceName] = "required";
          continue;
        }
        payload.push({ referenceName: field.referenceName, value: trimmed });
      } else {
        if (raw === "") {
          nextProblems[field.referenceName] = "required";
          continue;
        }
        const chosen = field.allowedValues?.[Number(raw)];
        if (chosen === undefined) {
          nextProblems[field.referenceName] = "invalid";
          continue;
        }
        payload.push({ referenceName: field.referenceName, value: chosen });
      }
    }

    const firstBadRef = Object.keys(nextProblems)[0];
    if (firstBadRef) {
      setLocalProblems(nextProblems);
      controlRefs.current.get(firstBadRef)?.focus();
      return;
    }

    setLocalProblems({});
    onSubmit(payload);
  }

  const hasUnsupported = state.unsupported.length > 0;
  const safeUrl = state.url.startsWith("https://") ? state.url : null;

  return (
    <div className="space-y-2.5 text-start">
      <div className="border-b border-line pb-1.5">
        <p className="text-xs font-semibold text-fg">
          <bdi dir="auto">{t("adoState.fieldsHeading", { state: state.state })}</bdi>
        </p>
        {!hasUnsupported && <p className="mt-0.5 text-[11px] text-muted">{t("adoState.fieldsIntro")}</p>}
      </div>

      {hasUnsupported ? (
        <div className="space-y-2">
          <p className="text-xs text-fg">
            <bdi dir="auto">{t("adoState.unsupportedNotice", { state: state.state })}</bdi>
          </p>
          <ul className="list-disc space-y-0.5 ps-4 text-xs text-fg">
            {state.unsupported.map((field) => (
              <li key={field.referenceName}>
                <bdi dir="auto">{field.name}</bdi>
              </li>
            ))}
          </ul>
          {safeUrl && (
            <a
              ref={(node) => {
                fallbackFocusRef.current = node;
              }}
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md border border-line bg-bg px-2.5 py-1.5 text-xs font-medium text-accent-fg hover:border-accent"
            >
              <span>{t("adoState.openInAdo", { number: workItemNumber })}</span>
              <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
            </a>
          )}
          <div className="flex items-center justify-end gap-1.5 pt-1">
            <button
              ref={(node) => {
                if (!safeUrl) fallbackFocusRef.current = node;
              }}
              type="button"
              aria-disabled={saving}
              onClick={() => {
                if (!saving) onCancel();
              }}
              className="rounded-md border border-line bg-bg px-2.5 py-1 text-xs font-medium text-fg hover:border-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
            >
              {t("adoState.cancel")}
            </button>
          </div>
        </div>
      ) : (
        <form noValidate onSubmit={handleSubmit} className="space-y-2.5">
          {state.fields.map((field, index) => {
            const inputId = `${formId}-field-${index}`;
            const hintId = `${formId}-hint-${index}`;
            const value = state.values[field.referenceName] ?? "";
            const activeProblem = localProblems[field.referenceName] ?? field.problem;
            const hasProblem = activeProblem !== null;
            const controlClass =
              "h-8 w-full rounded-md border border-line bg-bg px-2 text-xs text-fg outline-none focus:border-accent aria-[invalid=true]:border-red-500/70 aria-disabled:cursor-not-allowed aria-disabled:opacity-60";

            const setControlRef = (node: HTMLInputElement | HTMLSelectElement | null) => {
              if (node) controlRefs.current.set(field.referenceName, node);
              else controlRefs.current.delete(field.referenceName);
            };

            return (
              <div key={field.referenceName} className="space-y-1">
                <label htmlFor={inputId} className="block text-xs font-medium text-fg">
                  <bdi dir="auto">{field.name}</bdi>
                </label>

                {field.kind === "list" ? (
                  <select
                    ref={setControlRef}
                    id={inputId}
                    value={value}
                    aria-invalid={hasProblem ? true : undefined}
                    aria-describedby={hasProblem ? hintId : undefined}
                    aria-disabled={saving}
                    onChange={(event) => handleChange(field.referenceName, event.target.value)}
                    className={controlClass}
                  >
                    <option value="">{t("adoState.selectPlaceholder")}</option>
                    {(field.allowedValues ?? []).map((option, optIndex) => (
                      <option key={optIndex} value={String(optIndex)} dir="auto">
                        {String(option)}
                      </option>
                    ))}
                  </select>
                ) : field.kind === "number" ? (
                  <input
                    ref={setControlRef}
                    id={inputId}
                    type="number"
                    step="any"
                    inputMode="decimal"
                    value={value}
                    aria-invalid={hasProblem ? true : undefined}
                    aria-describedby={hasProblem ? hintId : undefined}
                    aria-disabled={saving}
                    onChange={(event) => handleChange(field.referenceName, event.target.value)}
                    className={controlClass}
                  />
                ) : field.kind === "date" ? (
                  <input
                    ref={setControlRef}
                    id={inputId}
                    type="date"
                    value={value}
                    aria-invalid={hasProblem ? true : undefined}
                    aria-describedby={hasProblem ? hintId : undefined}
                    aria-disabled={saving}
                    onChange={(event) => handleChange(field.referenceName, event.target.value)}
                    className={controlClass}
                  />
                ) : (
                  <input
                    ref={setControlRef}
                    id={inputId}
                    type="text"
                    dir="auto"
                    maxLength={255}
                    value={value}
                    aria-invalid={hasProblem ? true : undefined}
                    aria-describedby={hasProblem ? hintId : undefined}
                    aria-disabled={saving}
                    onChange={(event) => handleChange(field.referenceName, event.target.value)}
                    className={controlClass}
                  />
                )}

                {hasProblem && (
                  <p
                    id={hintId}
                    className={
                      activeProblem === "invalid"
                        ? "text-[11px] text-red-700 dark:text-red-400"
                        : "text-[11px] text-muted"
                    }
                  >
                    {activeProblem === "required" ? t("adoState.fieldRequired") : t("adoState.fieldInvalid")}
                  </p>
                )}
              </div>
            );
          })}

          {saving && (
            <p role="status" className="flex items-center gap-1.5 text-[11px] text-muted">
              <Loader2 className="size-3 shrink-0 animate-spin" aria-hidden="true" />
              <span>{t("adoState.saving")}</span>
            </p>
          )}

          {saveError && (
            <p role="alert" className="rounded-md bg-red-500/10 px-2 py-1.5 text-xs text-red-700 dark:text-red-400">
              <bdi>{saveError}</bdi>
            </p>
          )}

          <div className="flex items-center justify-end gap-1.5 pt-1">
            <button
              type="button"
              aria-disabled={saving}
              onClick={() => {
                if (!saving) onCancel();
              }}
              className="rounded-md border border-line bg-bg px-2.5 py-1 text-xs font-medium text-fg hover:border-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
            >
              {t("adoState.cancel")}
            </button>
            <button
              type="submit"
              aria-disabled={saving}
              className="rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-on-accent hover:bg-accent-hover aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
            >
              {t("adoState.save")}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
