"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type FormEvent, type InputHTMLAttributes } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "@/i18n/error-text";
import { useFormat } from "@/i18n/use-format";
import { apiFetch, fetchAll } from "@/lib/client-api";
import type { PublicIntegrationSettings } from "@/services/integrations/config";
import type { SyncProvider } from "@/services/integrations/sync";
import { AdoStatesTable } from "./AdoStatesTable";

const BUTTON =
  "shrink-0 rounded-lg border border-line px-3 py-1.5 text-sm font-medium hover:bg-bg disabled:cursor-not-allowed disabled:opacity-60";
const FIELD = "w-full min-w-0 rounded-lg border border-line bg-bg px-3 py-1.5 text-sm";
const SETTINGS_PATH = "/api/integrations/settings";

type SectionProps = {
  settings: PublicIntegrationSettings | null;
  onSettings: (settings: PublicIntegrationSettings) => void;
};

/** Busy, status and error state of one section's requests. */
function useAction() {
  const { t } = useTranslation("errors");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await action();
    } catch (cause) {
      setError(errorText(t, cause, t("unexpected")));
    } finally {
      setBusy(false);
    }
  }

  return { busy, error, status, setStatus, run };
}

function Feedback({ status, error }: { status: string | null; error: string | null }) {
  return (
    <>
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
    </>
  );
}

function Connection({
  details,
  lastSyncedAt,
  busy,
  onSync,
  onDisconnect,
}: {
  details: string;
  lastSyncedAt: string | null;
  busy: boolean;
  onSync: () => void;
  onDisconnect: () => void;
}) {
  const { t } = useTranslation("settings");
  const fmt = useFormat();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 text-sm">
        <p className="break-all" dir="ltr">
          {details}
        </p>
        <p className="mt-0.5 text-muted">
          {lastSyncedAt
            ? t("integrations.lastSynced", {
                time: fmt.date(lastSyncedAt, { dateStyle: "medium", timeStyle: "short" }),
              })
            : t("integrations.neverSynced")}
        </p>
      </div>
      <div className="flex gap-2">
        <button type="button" className={BUTTON} disabled={busy} onClick={onSync}>
          {t("integrations.sync")}
        </button>
        <button type="button" className={BUTTON} disabled={busy} onClick={onDisconnect}>
          {t("integrations.disconnect")}
        </button>
      </div>
    </div>
  );
}

function Field({ label, ...input }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <input id={id} className={FIELD} {...input} />
    </div>
  );
}

/** Syncs and disconnects one provider. */
function useConnection(provider: SyncProvider, disconnectBody: object, { onSettings }: SectionProps) {
  const router = useRouter();
  const action = useAction();

  const sync = (describe: (result: { events?: number; items?: number }) => string) =>
    void action.run(async () => {
      const result = await apiFetch<{ outlook?: { events: number }; azureDevOps?: { items: number } }>(
        "/api/integrations/sync",
        { method: "POST", body: { provider } },
      );
      onSettings(await apiFetch<PublicIntegrationSettings>(SETTINGS_PATH));
      action.setStatus(describe({ ...result.outlook, ...result.azureDevOps }));
      router.refresh();
    });

  const disconnect = () =>
    void action.run(async () => {
      onSettings(await apiFetch<PublicIntegrationSettings>(SETTINGS_PATH, { method: "PATCH", body: disconnectBody }));
      router.refresh();
    });

  const save = (body: object, describe: (result: { events?: number; items?: number }) => string, done?: () => void) =>
    void action.run(async () => {
      const result = await apiFetch<PublicIntegrationSettings & { events?: number; items?: number }>(SETTINGS_PATH, {
        method: "PATCH",
        body,
      });
      onSettings(result);
      done?.();
      action.setStatus(describe(result));
      router.refresh();
    });

  return { ...action, sync, disconnect, save };
}

function OutlookSection(props: SectionProps) {
  const { t } = useTranslation("settings");
  const { busy, error, status, sync, disconnect, save } = useConnection("outlook", { icsUrl: null }, props);
  const [url, setUrl] = useState("");
  const outlook = props.settings?.outlook;
  const synced = ({ events = 0 }: { events?: number }) => t("integrations.synced", { count: events });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    save({ icsUrl: url }, synced, () => setUrl(""));
  };

  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold">{t("integrations.outlookTitle")}</h3>
      <p className="text-sm text-muted">{t("integrations.description")}</p>
      {outlook?.configured && (
        <Connection
          details={outlook.hint ?? ""}
          lastSyncedAt={outlook.lastSyncedAt}
          busy={busy}
          onSync={() => sync(synced)}
          onDisconnect={disconnect}
        />
      )}
      <form onSubmit={submit} className="space-y-2">
        <Field
          label={t("integrations.urlLabel")}
          type="password"
          autoComplete="off"
          dir="ltr"
          required
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder="https://outlook.office365.com/owa/calendar/…/calendar.ics"
        />
        <p className="text-xs text-muted">{t("integrations.urlHelp")}</p>
        <button type="submit" className={BUTTON} disabled={busy}>
          {t("integrations.save")}
        </button>
      </form>
      <Feedback status={status} error={error} />
    </section>
  );
}

type ProjectOption = { id: string; title: string };

function AzureDevOpsSection(props: SectionProps) {
  const { t } = useTranslation("settings");
  const { busy, error, status, run, sync, disconnect, save } = useConnection(
    "azure_devops",
    { azureDevOps: null },
    props,
  );
  const targetId = useId();
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [form, setForm] = useState({ project: "", targetProjectId: "" });
  const connection = props.settings?.azureDevOps;
  const synced = ({ items = 0 }: { items?: number }) => t("integrations.azureDevOps.synced", { count: items });

  useEffect(() => {
    void run(async () => setProjects(await fetchAll<ProjectOption>("/api/projects")));
  }, []);

  useEffect(() => {
    if (!connection) return;
    setForm({ project: connection.project ?? "", targetProjectId: connection.targetProjectId ?? "" });
  }, [connection?.project, connection?.targetProjectId]);

  const set = (field: keyof typeof form) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [field]: event.target.value }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    // A target project that no longer exists is not in the list, so it is not sent.
    const targetProjectId = projects.some(({ id }) => id === form.targetProjectId) ? form.targetProjectId : null;
    save({ azureDevOps: { ...form, targetProjectId } }, synced);
  };

  return (
    <section className="space-y-3 border-t border-line pt-4">
      <h3 className="text-sm font-semibold">{t("integrations.azureDevOps.title")}</h3>
      <p className="text-sm text-muted">{t("integrations.azureDevOps.description")}</p>
      {connection && (
        <p className="text-sm text-muted">
          <bdi>
            {connection.serverToken === "set"
              ? t("integrations.azureDevOps.serverSet", { address: connection.orgUrl ?? "" })
              : t(`integrations.azureDevOps.${connection.serverToken === "missing" ? "serverMissing" : "serverInvalid"}`)}
          </bdi>
        </p>
      )}
      {connection?.project && connection.serverToken === "set" && !connection.configured && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
          {t("integrations.azureDevOps.organizationChanged")}
        </p>
      )}
      {connection?.project && (
        <Connection
          details={connection.project}
          lastSyncedAt={connection.lastSyncedAt}
          busy={busy}
          onSync={() => sync(synced)}
          onDisconnect={disconnect}
        />
      )}
      {connection?.configured && connection.prAccess && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
          {t(connection.prAccess === "denied" ? "integrations.azureDevOps.prAccessDenied" : "integrations.azureDevOps.prAccessError")}
        </p>
      )}
      <form onSubmit={submit} className="space-y-2">
        <Field
          label={t("integrations.azureDevOps.projectLabel")}
          dir="auto"
          required
          value={form.project}
          onChange={set("project")}
        />
        <div className="space-y-1">
          <label htmlFor={targetId} className="block text-sm font-medium">
            {t("integrations.azureDevOps.targetLabel")}
          </label>
          <select id={targetId} className={FIELD} value={form.targetProjectId} onChange={set("targetProjectId")}>
            <option value="">{t("integrations.azureDevOps.noTarget")}</option>
            {projects.map(({ id, title }) => (
              <option key={id} value={id} dir="auto">
                {title}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className={BUTTON} disabled={busy || connection?.serverToken !== "set"}>
          {t("integrations.save")}
        </button>
      </form>
      {connection?.project && (
        <p className="text-xs text-muted">{t("integrations.azureDevOps.disconnectHelp")}</p>
      )}
      {connection?.configured && (
        <div className="space-y-1.5 rounded-xl border border-line bg-bg/40 p-3">
          <label className="flex items-start gap-2.5 text-sm font-medium">
            <input
              type="checkbox"
              className="mt-0.5 shrink-0"
              checked={connection.writeBackEnabled}
              disabled={busy}
              onChange={(event) => {
                const enabled = event.target.checked;
                save(
                  { azureDevOpsWriteBack: enabled },
                  () =>
                    t(
                      enabled
                        ? "integrations.azureDevOps.writeBackEnabled"
                        : "integrations.azureDevOps.writeBackDisabled",
                    ),
                );
              }}
            />
            <span>{t("integrations.azureDevOps.writeBackLabel")}</span>
          </label>
          <p className="ps-6 text-xs text-muted">{t("integrations.azureDevOps.writeBackHelp")}</p>
        </div>
      )}
      {connection?.configured && (
        <AdoStatesTable
          key={`${connection.orgUrl}/${connection.project}`}
          knownStates={connection.knownStates}
          initialStateMap={connection.stateMap}
          initialExcludedStates={connection.excludedStates}
          onSettings={props.onSettings}
        />
      )}
      <Feedback status={status} error={error} />
    </section>
  );
}

const WEBHOOK_PATH = "/api/integrations/webhook";
const EMAIL_EXAMPLE = `{
  "type": "outlook_email",
  "externalId": "<Message Id>",
  "subject": "<Subject>",
  "sender": "<From>",
  "snippet": "<Body Preview>",
  "webLink": "<Web Link>"
}`;
const TEAMS_EXAMPLE = `{
  "type": "teams_message",
  "externalId": "<Message ID>",
  "sender": "<Sender display name>",
  "channel": "<Channel name>",
  "snippet": "<Plain text message content>",
  "webLink": "<Link to message>"
}`;

/** A value or example with a button that copies it. */
function Copyable({ label, value }: { label: string; value: string }) {
  const { t } = useTranslation("settings");
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [value]);

  const copy = () =>
    void navigator.clipboard
      ?.writeText(value)
      .then(() => setCopied(true))
      .catch(() => {});

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">{label}</p>
        <button type="button" className={BUTTON} onClick={copy}>
          <span aria-live="polite">{copied ? t("integrations.webhook.copied") : t("integrations.webhook.copy")}</span>
        </button>
      </div>
      <pre dir="ltr" className="overflow-x-auto rounded-lg border border-line bg-bg p-3 text-start text-xs">
        {value}
      </pre>
    </div>
  );
}

function WebhookSection({ settings, onSettings }: SectionProps) {
  const { t } = useTranslation("settings");
  const { busy, error, status, setStatus, run } = useAction();
  const [secret, setSecret] = useState<string | null>(null);
  const [endpoint, setEndpoint] = useState(WEBHOOK_PATH);
  const webhook = settings?.webhook;

  useEffect(() => setEndpoint(`${window.location.origin}${WEBHOOK_PATH}`), []);

  const change = (webhookSecret: "rotate" | null) =>
    void run(async () => {
      const result = await apiFetch<PublicIntegrationSettings & { secret?: string }>(SETTINGS_PATH, {
        method: "PATCH",
        body: { webhookSecret },
      });
      const { secret: generated, ...saved } = result;
      onSettings(saved);
      setSecret(generated ?? null);
      if (webhookSecret === null) setStatus(t("integrations.webhook.revoked"));
    });

  return (
    <section className="space-y-3 border-t border-line pt-4">
      <h3 className="text-sm font-semibold">{t("integrations.webhook.title")}</h3>
      <p className="text-sm text-muted">{t("integrations.webhook.description")}</p>
      <Copyable label={t("integrations.webhook.endpointLabel")} value={endpoint} />
      {webhook?.configured && (
        <p className="text-sm">
          <bdi>{t("integrations.webhook.current", { hint: webhook.hint ?? "" })}</bdi>
        </p>
      )}
      {secret && (
        <div className="space-y-1">
          <Copyable label={t("integrations.webhook.secretLabel")} value={secret} />
          <p role="status" className="text-sm font-medium">
            {t("integrations.webhook.secretOnce")}
          </p>
        </div>
      )}
      <p className="text-xs text-muted">{t("integrations.webhook.secretHelp")}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={BUTTON} disabled={busy} onClick={() => change("rotate")}>
          {webhook?.configured ? t("integrations.webhook.rotate") : t("integrations.webhook.generate")}
        </button>
        {webhook?.configured && (
          <button type="button" className={BUTTON} disabled={busy} onClick={() => change(null)}>
            {t("integrations.webhook.revoke")}
          </button>
        )}
      </div>
      <Copyable label={t("integrations.webhook.emailExample")} value={EMAIL_EXAMPLE} />
      <Copyable label={t("integrations.webhook.teamsExample")} value={TEAMS_EXAMPLE} />
      <Feedback status={status} error={error} />
    </section>
  );
}

function BriefingSection({ settings, onSettings }: SectionProps) {
  const { t } = useTranslation("settings");
  const { busy, error, status, setStatus, run } = useAction();
  const [url, setUrl] = useState("");
  const [daily, setDaily] = useState(false);
  const teams = settings?.teams;

  useEffect(() => setDaily(teams?.briefingEnabled ?? false), [teams?.briefingEnabled]);

  const patch = (body: { teams: { webhookUrl?: string; briefingEnabled: boolean } | null }, done?: string) =>
    void run(async () => {
      onSettings(await apiFetch<PublicIntegrationSettings>(SETTINGS_PATH, { method: "PATCH", body }));
      setUrl("");
      if (done) setStatus(done);
    });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    patch({ teams: { webhookUrl: url || undefined, briefingEnabled: daily } }, t("integrations.briefing.saved"));
  };

  const send = () =>
    void run(async () => {
      await apiFetch("/api/integrations/briefing", { method: "POST", body: {} });
      setStatus(t("integrations.briefing.sent"));
    });

  const disconnect = () => patch({ teams: null });

  return (
    <section className="space-y-3 border-t border-line pt-4">
      <h3 className="text-sm font-semibold">{t("integrations.briefing.title")}</h3>
      <p className="text-sm text-muted">{t("integrations.briefing.description")}</p>
      {teams?.configured && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 break-all text-sm" dir="ltr">
            {teams.hint}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BUTTON} disabled={busy} onClick={send}>
              {t("integrations.briefing.send")}
            </button>
            <button type="button" className={BUTTON} disabled={busy} onClick={disconnect}>
              {t("integrations.disconnect")}
            </button>
          </div>
        </div>
      )}
      <form onSubmit={submit} className="space-y-2">
        <Field
          label={t("integrations.briefing.urlLabel")}
          type="password"
          autoComplete="off"
          dir="ltr"
          required={!teams?.configured}
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
        <p className="text-xs text-muted">{t("integrations.briefing.urlHelp")}</p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={daily} onChange={(event) => setDaily(event.target.checked)} />
          <span>{t("integrations.briefing.daily")}</span>
        </label>
        <button type="submit" className={BUTTON} disabled={busy}>
          {t("integrations.briefing.save")}
        </button>
      </form>
      <Feedback status={status} error={error} />
    </section>
  );
}

/** Connects Outlook, Azure DevOps, Power Automate and Teams. */
export function IntegrationsTab() {
  const [settings, setSettings] = useState<PublicIntegrationSettings | null>(null);
  const { error, run } = useAction();

  useEffect(() => {
    void run(async () => setSettings(await apiFetch<PublicIntegrationSettings>(SETTINGS_PATH)));
  }, []);

  const props = { settings, onSettings: setSettings };
  return (
    <div className="space-y-4 px-1">
      <Feedback status={null} error={error} />
      <OutlookSection {...props} />
      <AzureDevOpsSection {...props} />
      <WebhookSection {...props} />
      <BriefingSection {...props} />
    </div>
  );
}
