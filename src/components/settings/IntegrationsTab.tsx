"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "@/i18n/error-text";
import { useFormat } from "@/i18n/use-format";
import { apiFetch } from "@/lib/client-api";
import type { PublicIntegrationSettings } from "@/services/integrations/config";

const BUTTON =
  "shrink-0 rounded-lg border border-line px-3 py-1.5 text-sm font-medium hover:bg-bg disabled:cursor-not-allowed disabled:opacity-60";

/** Connects a published Outlook calendar and syncs it on demand. */
export function IntegrationsTab() {
  const { t } = useTranslation(["settings", "errors"]);
  const fmt = useFormat();
  const router = useRouter();
  const inputId = useId();
  const [outlook, setOutlook] = useState<PublicIntegrationSettings["outlook"] | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const load = async () => setOutlook((await apiFetch<PublicIntegrationSettings>("/api/integrations/settings")).outlook);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await action();
    } catch (cause) {
      setError(errorText(t, cause, t("errors:unexpected")));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void run(load);
  }, []);

  async function sync() {
    const { events } = await apiFetch<{ events: number }>("/api/integrations/sync", { method: "POST", body: {} });
    await load();
    setStatus(t("integrations.synced", { count: events }));
    router.refresh();
  }

  const save = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      const result = await apiFetch<PublicIntegrationSettings & { events: number }>("/api/integrations/settings", {
        method: "PATCH",
        body: { icsUrl: url },
      });
      setOutlook(result.outlook);
      setUrl("");
      setStatus(t("integrations.synced", { count: result.events }));
      router.refresh();
    });
  };

  const disconnect = () =>
    run(async () => {
      await apiFetch("/api/integrations/settings", { method: "PATCH", body: { icsUrl: null } });
      await load();
      router.refresh();
    });

  return (
    <div className="space-y-3 px-1">
      <p className="text-sm text-muted">{t("integrations.description")}</p>
      {outlook?.configured && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 text-sm">
            <p className="break-all" dir="ltr">
              {outlook.hint}
            </p>
            <p className="mt-0.5 text-muted">
              {outlook.lastSyncedAt
                ? t("integrations.lastSynced", {
                    time: fmt.date(outlook.lastSyncedAt, { dateStyle: "medium", timeStyle: "short" }),
                  })
                : t("integrations.neverSynced")}
            </p>
          </div>
          <div className="flex gap-2">
            <button type="button" className={BUTTON} disabled={busy} onClick={() => void run(sync)}>
              {t("integrations.sync")}
            </button>
            <button type="button" className={BUTTON} disabled={busy} onClick={() => void disconnect()}>
              {t("integrations.disconnect")}
            </button>
          </div>
        </div>
      )}
      <form onSubmit={save} className="space-y-1.5">
        <label htmlFor={inputId} className="block text-sm font-medium">
          {t("integrations.urlLabel")}
        </label>
        <div className="flex flex-wrap gap-2">
          <input
            id={inputId}
            type="password"
            autoComplete="off"
            dir="ltr"
            required
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://outlook.office365.com/owa/calendar/…/calendar.ics"
            className="min-w-0 flex-1 basis-64 rounded-lg border border-line bg-bg px-3 py-1.5 text-sm"
          />
          <button type="submit" className={BUTTON} disabled={busy}>
            {t("integrations.save")}
          </button>
        </div>
        <p className="text-xs text-muted">{t("integrations.urlHelp")}</p>
      </form>
      {status && (
        <p role="status" className="text-sm">
          {status}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          <bdi>{error}</bdi>
        </p>
      )}
    </div>
  );
}
