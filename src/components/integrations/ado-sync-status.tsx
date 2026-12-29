"use client";

import { RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useShell } from "@/components/shell/shell-context";
import { errorText } from "@/i18n/error-text";
import { useFormat } from "@/i18n/use-format";
import { apiFetch } from "@/lib/client-api";
import { msUntilNextMinute } from "@/lib/date";

const STALE_MS = 15 * 60 * 1000;

export type AdoSyncInfo = {
  lastSyncedAt: string | null;
};

type AutoSyncResponse = {
  skipped: boolean;
  lastSyncedAt?: string | null;
  azureDevOps?: { syncedAt: string };
};

type ManualSyncResponse = {
  azureDevOps?: { syncedAt: string };
};

/**
 * Shows Azure DevOps sync freshness with a manual refresh button, and quietly refreshes
 * once after render when data is over 15 minutes old. Renders nothing when disconnected or for guests.
 */
export function AdoSyncStatus({
  adoSync,
  initialNowMs,
}: {
  adoSync: AdoSyncInfo | null;
  initialNowMs: number;
}) {
  const { t } = useTranslation(["common", "errors"]);
  const fmt = useFormat();
  const router = useRouter();
  const { notify } = useShell();

  const [syncedAt, setSyncedAt] = useState<string | null>(adoSync?.lastSyncedAt ?? null);
  const [nowMs, setNowMs] = useState(initialNowMs);
  const [syncing, setSyncing] = useState<"auto" | "manual" | null>(null);
  const autoRanRef = useRef(false);
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setSyncedAt(adoSync?.lastSyncedAt ?? null);
  }, [adoSync?.lastSyncedAt]);

  useEffect(() => {
    if (!adoSync) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = () => setNowMs(Date.now());
    const scheduleNext = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (document.visibilityState === "visible") tick();
        scheduleNext();
      }, msUntilNextMinute(Date.now()));
    };
    scheduleNext();
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        tick();
        scheduleNext();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [adoSync]);

  useEffect(() => {
    if (!adoSync || autoRanRef.current) return;
    const lastMs = adoSync.lastSyncedAt ? Date.parse(adoSync.lastSyncedAt) : NaN;
    if (Number.isFinite(lastMs) && Date.now() - lastMs <= STALE_MS) return;

    autoRanRef.current = true;
    setSyncing("auto");
    // This runs once, so new props or a Strict Mode rerun must not drop its result: only leaving the page does.
    void apiFetch<AutoSyncResponse>("/api/integrations/sync", {
      method: "POST",
      body: { provider: "azure_devops", ifStale: true },
    })
      .then((result) => {
        if (!mountedRef.current) return;
        if (!result.skipped) {
          if (result.azureDevOps?.syncedAt) setSyncedAt(result.azureDevOps.syncedAt);
          setNowMs(Date.now());
          router.refresh();
        } else if (result.lastSyncedAt) {
          setSyncedAt(result.lastSyncedAt);
        }
      })
      .catch(() => {
        // A failed automatic refresh stays quiet and keeps the previous "Synced X ago" text.
      })
      .finally(() => {
        if (mountedRef.current) setSyncing(null);
      });
  }, [adoSync, router]);

  if (!adoSync) return null;

  function formatSyncedLabel(): string {
    if (syncing === "manual") return t("common:adoSync.refreshing");
    if (!syncedAt) return t("common:adoSync.neverSynced");
    const diffSec = Math.max(0, Math.floor((nowMs - Date.parse(syncedAt)) / 1000));
    if (Number.isNaN(diffSec)) return t("common:adoSync.neverSynced");
    if (diffSec < 60) return t("common:adoSync.syncedJustNow");
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return t("common:adoSync.syncedMinutesAgo", { count: diffMin });
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return t("common:adoSync.syncedHoursAgo", { count: diffHr });
    const diffDays = Math.floor(diffHr / 24);
    if (diffDays < 7) return t("common:adoSync.syncedDaysAgo", { count: diffDays });
    return t("common:adoSync.syncedOn", { date: fmt.date(syncedAt, { month: "short", day: "numeric" }) });
  }

  async function handleManualRefresh() {
    if (syncing !== null) return;
    setSyncing("manual");
    try {
      const result = await apiFetch<ManualSyncResponse>("/api/integrations/sync", {
        method: "POST",
        body: { provider: "azure_devops" },
      });
      if (result.azureDevOps?.syncedAt) setSyncedAt(result.azureDevOps.syncedAt);
      setNowMs(Date.now());
      router.refresh();
    } catch (cause) {
      notify(errorText(t, cause, t("common:adoSync.error")));
    } finally {
      setSyncing(null);
    }
  }

  return (
    <div className="inline-flex items-center gap-2 text-xs text-muted">
      <span aria-live="polite">
        <bdi>{formatSyncedLabel()}</bdi>
      </span>
      <button
        type="button"
        onClick={() => void handleManualRefresh()}
        disabled={syncing !== null}
        aria-label={t("common:adoSync.refreshAria")}
        className="inline-flex items-center gap-1 rounded-lg border border-line bg-bg px-2 py-1 text-xs font-medium text-fg hover:border-accent hover:text-accent-fg disabled:cursor-not-allowed disabled:opacity-60"
      >
        <RefreshCw className={`size-3.5 ${syncing !== null ? "animate-spin" : ""}`} aria-hidden="true" />
        <span>{t("common:adoSync.refresh")}</span>
      </button>
    </div>
  );
}
