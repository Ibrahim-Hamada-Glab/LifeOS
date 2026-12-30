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
import type { WorkItemStateTransitions } from "@/services/integrations/work-items";
import type { TaskItem } from "./types";

export type AdoStatePatchResponse = {
  task: TaskItem;
  nextOccurrence?: TaskItem;
  link: TaskLink;
};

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

  // The button can sit anywhere in a wrapped row, so move the menu back when it would leave the screen.
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!open || !menu) return;
    const { left, right } = menu.getBoundingClientRect();
    const maxRight = document.documentElement.clientWidth - VIEWPORT_MARGIN;
    const shift = left < VIEWPORT_MARGIN ? VIEWPORT_MARGIN - left : Math.min(0, maxRight - right);
    menu.style.transform = shift ? `translateX(${shift}px)` : "";
  }, [open]);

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
    if (!open || loading || !transitions || transitions.length === 0) return;
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, [open, loading, transitions]);

  // Close when clicking outside the picker (unless a write is currently in flight).
  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: PointerEvent) {
      if (saving) return;
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open, saving]);

  function closeAndFocusButton() {
    setOpen(false);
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

  async function handleSelect(targetState: string) {
    if (saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      const result = await apiFetch<AdoStatePatchResponse>(
        `/api/integrations/work-items/${encodeURIComponent(taskId)}/state`,
        {
          method: "PATCH",
          body: {
            state: targetState,
            expectedState: loadedCurrentState ?? link.state,
          },
        },
      );
      // The row may be gone by now (another view or filter), but the page still needs the result.
      onUpdated(result);
      closeAndFocusButton();
    } catch (cause) {
      const message = errorText(t, cause, t("adoState.updateError"));
      if (cause instanceof ApiError && (cause.code === "adoStateChanged" || cause.code === "adoWrittenLocalFailed")) {
        notify(message);
        closeAndFocusButton();
        router.refresh();
      } else if (containerRef.current) {
        setSaveError(message);
      } else {
        // The row is gone, so its menu cannot show the error.
        notify(message);
      }
    } finally {
      setSaving(false);
    }
  }

  const stateColor = link.metadata?.stateColor;
  const displayState = link.state;

  return (
    <div ref={containerRef} className="relative inline-flex">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={t("adoState.buttonAria", { number: link.number, state: displayState })}
        title={t("adoState.buttonAria", { number: link.number, state: displayState })}
        // Not `disabled`, which would drop the keyboard focus while saving.
        aria-disabled={saving}
        onClick={() => {
          if (!saving) setOpen((current) => !current);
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
          role="menu"
          aria-label={t("adoState.menuAria", { number: link.number })}
          aria-busy={loading || saving}
          onKeyDown={handleMenuKeyDown}
          className="absolute top-full start-0 z-30 mt-1 w-56 max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-surface p-1.5 shadow-lg sm:start-auto sm:end-0"
        >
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
                  onClick={() => void handleSelect(option.state)}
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
        </div>
      )}
    </div>
  );
}
