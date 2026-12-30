"use client";

import { ChevronDown, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { useShell } from "@/components/shell/shell-context";
import { errorText } from "@/i18n/error-text";
import { ApiError, apiFetch } from "@/lib/client-api";
import type { WorkItemStateOption } from "@/services/integrations/azure-devops";
import type { TaskLink } from "@/services/integrations/source-links";
import type {
  AdoRequiredField,
  AdoUnsupportedField,
  WorkItemStateTransitions,
} from "@/services/integrations/work-items";
import {
  AdoRequiredFieldsForm,
  mergeRequiredFields,
  type RequiredFieldsDialogState,
  type SubmittedFieldValue,
} from "./ado-required-fields-form";
import type { TaskItem } from "./types";

export type AdoStatePatchResponse = {
  outcome: "updated";
  task: TaskItem;
  nextOccurrence?: TaskItem;
  link: TaskLink;
};

type AdoFieldsRequiredResponse = {
  outcome: "fields_required";
  rev: number;
  state: string;
  fields: AdoRequiredField[];
  unsupported: AdoUnsupportedField[];
  url: string;
};

type AdoStateApiResponse = AdoStatePatchResponse | AdoFieldsRequiredResponse;

/** Space kept between the menu and the sides of the screen, in pixels. */
const VIEWPORT_MARGIN = 8;

/**
 * Separate state button and popover picker shown next to the #123 link in the /tasks list
 * when Azure DevOps state write-back is enabled.
 */
export function AdoStatePicker({
  taskId,
  link,
  onUpdated,
}: {
  taskId: string;
  link: TaskLink;
  onUpdated: (result: AdoStatePatchResponse) => void;
}) {
  const { t } = useTranslation(["tasks", "errors"]);
  const tRef = useRef(t);
  tRef.current = t;
  const router = useRouter();
  const { notify } = useShell();
  const menuId = useId();

  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const loadSeqRef = useRef(0);

  const [open, setOpen] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [loadedCurrentState, setLoadedCurrentState] = useState<string | null>(null);
  const [transitions, setTransitions] = useState<WorkItemStateOption[] | null>(null);
  const [fieldsRequired, setFieldsRequired] = useState<RequiredFieldsDialogState | null>(null);

  // The button can sit anywhere in a wrapped row, so move the popover back when it would leave the screen.
  useLayoutEffect(() => {
    const popover = menuRef.current;
    if (!open || !popover) return;
    popover.style.transform = "";
    const { left, right } = popover.getBoundingClientRect();
    const maxRight = document.documentElement.clientWidth - VIEWPORT_MARGIN;
    const shift = left < VIEWPORT_MARGIN ? VIEWPORT_MARGIN - left : Math.min(0, maxRight - right);
    popover.style.transform = shift ? `translateX(${shift}px)` : "";
  }, [open, fieldsRequired?.version, loading, loadError, saveError, transitions]);

  // Load valid transitions whenever the picker opens. Aborting in cleanup keeps React Strict Mode from sticking in loading.
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setLoadError(null);
    setSaveError(null);
    setTransitions(null);
    setLoadedCurrentState(null);
    setFieldsRequired(null);

    apiFetch<WorkItemStateTransitions>(`/api/integrations/work-items/${encodeURIComponent(taskId)}/state`, {
      method: "GET",
      signal: controller.signal,
    })
      .then((data) => {
        if (controller.signal.aborted || loadSeqRef.current !== seq) return;
        setLoadedCurrentState(data.currentState);
        setTransitions(data.transitions);
        setLoading(false);
      })
      .catch((cause) => {
        if (controller.signal.aborted || loadSeqRef.current !== seq) return;
        setLoadError(errorText(tRef.current, cause, tRef.current("adoState.loadError")));
        setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [open, taskId, reloadTick]);

  // Move focus into the menu once choices finish loading so keyboard users can arrow through immediately.
  useEffect(() => {
    if (!open || loading || fieldsRequired || !transitions || transitions.length === 0) return;
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, [open, loading, fieldsRequired, transitions]);

  // Close when clicking outside the menu (never while saving or while the required-fields form is open).
  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: PointerEvent) {
      if (saving || fieldsRequired) return;
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open, saving, fieldsRequired]);

  function closeAndFocusButton() {
    setOpen(false);
    setFieldsRequired(null);
    setSaveError(null);
    buttonRef.current?.focus();
  }

  function handleTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "ArrowDown" && !open) {
      event.preventDefault();
      setOpen(true);
    } else if (event.key === "Escape" && open && !saving) {
      event.preventDefault();
      closeAndFocusButton();
    }
  }

  function handleDialogKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      if (saving) return;
      event.preventDefault();
      closeAndFocusButton();
    }
  }

  function handleMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      if (saving) return;
      event.preventDefault();
      closeAndFocusButton();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [],
    );
    if (items.length === 0) return;
    event.preventDefault();
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    let nextIndex = 0;
    if (event.key === "ArrowDown") {
      nextIndex = currentIndex >= 0 ? (currentIndex + 1) % items.length : 0;
    } else if (event.key === "ArrowUp") {
      nextIndex = currentIndex >= 0 ? (currentIndex - 1 + items.length) % items.length : items.length - 1;
    } else if (event.key === "End") {
      nextIndex = items.length - 1;
    }
    items[nextIndex]?.focus();
  }

  async function sendStatePatch(
    targetState: string,
    extra?: { fields: SubmittedFieldValue[]; expectedRev: number },
  ) {
    if (saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const result = await apiFetch<AdoStateApiResponse>(
        `/api/integrations/work-items/${encodeURIComponent(taskId)}/state`,
        {
          method: "PATCH",
          body: {
            state: targetState,
            expectedState: loadedCurrentState ?? link.state,
            ...(extra ? { fields: extra.fields, expectedRev: extra.expectedRev } : {}),
          },
        },
      );
      if (result.outcome === "fields_required") {
        if (!containerRef.current) {
          notify(
            tRef.current("adoState.fieldsRequiredUnmounted", {
              number: link.number,
              state: result.state,
            }),
          );
          return;
        }
        setFieldsRequired((prev) => mergeRequiredFields(prev, result));
        return;
      }
      // The row may be gone by now (another view or filter), but the page still needs the result.
      onUpdated(result);
      closeAndFocusButton();
    } catch (cause) {
      const message = errorText(tRef.current, cause, tRef.current("adoState.updateError"));
      if (
        cause instanceof ApiError &&
        (cause.code === "adoStateChanged" ||
          cause.code === "adoItemChanged" ||
          cause.code === "adoWrittenLocalFailed")
      ) {
        notify(message);
        closeAndFocusButton();
        router.refresh();
      } else if (containerRef.current) {
        setSaveError(message);
      } else {
        // The row is gone, so its popover cannot show the error.
        notify(message);
      }
    } finally {
      setSaving(false);
    }
  }

  function handleFieldValueChange(referenceName: string, value: string) {
    setFieldsRequired((prev) =>
      prev ? { ...prev, values: { ...prev.values, [referenceName]: value } } : prev,
    );
  }

  function handleFieldsSubmit(fields: SubmittedFieldValue[]) {
    if (!fieldsRequired) return;
    void sendStatePatch(fieldsRequired.state, { fields, expectedRev: fieldsRequired.rev });
  }

  const stateColor = link.metadata?.stateColor;
  const displayState = link.state;

  return (
    <div ref={containerRef} className="relative inline-flex">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup={fieldsRequired ? "dialog" : "menu"}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={t("adoState.buttonAria", { number: link.number, state: displayState })}
        title={t("adoState.buttonAria", { number: link.number, state: displayState })}
        // Not `disabled`, which would drop the keyboard focus while saving.
        aria-disabled={saving}
        onClick={() => {
          if (saving) return;
          if (open) {
            setOpen(false);
            setFieldsRequired(null);
            setSaveError(null);
          } else {
            setOpen(true);
          }
        }}
        onKeyDown={handleTriggerKeyDown}
        className="inline-flex items-center gap-1 rounded-md border border-line bg-bg px-2 py-0.5 text-xs font-medium text-fg hover:border-accent hover:text-accent-fg aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
      >
        {stateColor && (
          <span
            className="size-2 shrink-0 rounded-full"
            style={{ backgroundColor: stateColor }}
            aria-hidden="true"
          />
        )}
        <bdi dir="auto" className="max-w-[120px] truncate">
          {displayState}
        </bdi>
        <ChevronDown className="size-3 shrink-0 text-muted" aria-hidden="true" />
      </button>

      {open && (
        <div
          id={menuId}
          ref={menuRef}
          role={fieldsRequired ? "dialog" : "menu"}
          aria-label={
            fieldsRequired
              ? t("adoState.fieldsDialogAria", { number: link.number, state: fieldsRequired.state })
              : t("adoState.menuAria", { number: link.number })
          }
          aria-busy={loading || saving}
          onKeyDown={fieldsRequired ? handleDialogKeyDown : handleMenuKeyDown}
          className={
            fieldsRequired
              ? "absolute top-full start-0 z-30 mt-1 max-h-[min(70vh,28rem)] w-72 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-line bg-surface p-2.5 shadow-lg sm:start-auto sm:end-0"
              : "absolute top-full start-0 z-30 mt-1 max-h-[min(70vh,28rem)] w-56 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-line bg-surface p-1.5 shadow-lg sm:start-auto sm:end-0"
          }
        >
          {fieldsRequired ? (
            <AdoRequiredFieldsForm
              workItemNumber={link.number}
              state={fieldsRequired}
              saving={saving}
              saveError={saveError}
              onValueChange={handleFieldValueChange}
              onSubmit={handleFieldsSubmit}
              onCancel={closeAndFocusButton}
            />
          ) : (
            <>
              <p className="border-b border-line px-2 py-1 text-[11px] text-muted">
                <bdi dir="auto">{t("adoState.current", { state: loadedCurrentState ?? displayState })}</bdi>
              </p>

              {loading ? (
                <div role="status" className="flex items-center gap-2 px-2 py-2.5 text-xs text-muted">
                  <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
                  <span>{t("adoState.loading")}</span>
                </div>
              ) : loadError ? (
                <div className="space-y-1.5 px-2 py-2">
                  <p role="alert" className="text-xs text-red-700 dark:text-red-400">
                    <bdi>{loadError}</bdi>
                  </p>
                  <button
                    type="button"
                    onClick={() => setReloadTick((tick) => tick + 1)}
                    className="rounded-md border border-line px-2 py-1 text-xs font-medium text-fg hover:bg-bg"
                  >
                    {t("adoState.retry")}
                  </button>
                </div>
              ) : !transitions || transitions.length === 0 ? (
                <p className="px-2 py-2 text-xs text-muted">{t("adoState.empty")}</p>
              ) : (
                <div className="mt-1 space-y-0.5">
                  {transitions.map((option) => (
                    <button
                      key={option.state}
                      type="button"
                      role="menuitem"
                      aria-disabled={saving}
                      onClick={() => void sendStatePatch(option.state)}
                      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-xs text-fg hover:bg-bg focus:bg-bg focus:outline-none aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
                    >
                      {option.color && (
                        <span
                          className="size-2 shrink-0 rounded-full"
                          style={{ backgroundColor: option.color }}
                          aria-hidden="true"
                        />
                      )}
                      <bdi dir="auto" className="truncate">
                        {option.state}
                      </bdi>
                    </button>
                  ))}
                </div>
              )}

              {saving && (
                <p role="status" className="flex items-center gap-1.5 px-2 pt-1.5 text-[11px] text-muted">
                  <Loader2 className="size-3 shrink-0 animate-spin" aria-hidden="true" />
                  <span>{t("adoState.saving")}</span>
                </p>
              )}

              {saveError && (
                <p role="alert" className="mt-1 rounded-md bg-red-500/10 px-2 py-1.5 text-xs text-red-700 dark:text-red-400">
                  <bdi>{saveError}</bdi>
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
