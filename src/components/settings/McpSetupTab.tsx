"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { McpConfig } from "@/app/api/backup/mcp-config/route";
import { errorText } from "@/i18n/error-text";
import { APP_NAME } from "@/lib/brand";
import { apiFetch } from "@/lib/client-api";

const COPIED_MS = 2000;

function Snippet({ label, code }: { label: string; code: string }) {
  const { t } = useTranslation(["settings", "common"]);
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    if (status === "idle") return;
    const timer = setTimeout(() => setStatus("idle"), COPIED_MS);
    return () => clearTimeout(timer);
  }, [status]);

  const copy = () =>
    navigator.clipboard.writeText(code).then(
      () => setStatus("copied"),
      () => setStatus("failed"),
    );

  const statusLabel = {
    idle: t("common:actions.copy"),
    copied: t("common:actions.copied"),
    failed: t("mcp.copyFailed"),
  }[status];

  return (
    <div className="mt-3 overflow-hidden rounded-lg border border-line bg-bg">
      <div className="flex items-center justify-between gap-3 border-b border-line px-3 py-1.5">
        <span className="min-w-0 text-xs break-all text-muted">
          <bdi>{label}</bdi>
        </span>
        <button
          type="button"
          aria-label={t("mcp.copyAria", { label })}
          className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-accent-fg hover:bg-surface"
          onClick={copy}
        >
          <span aria-live="polite">{statusLabel}</span>
        </button>
      </div>
      <pre dir="ltr" className="overflow-x-auto p-3 text-xs leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function Client({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="py-4">
      <h3 className="text-sm font-medium">{title}</h3>
      {children}
    </section>
  );
}

const Hint = ({ children }: { children: ReactNode }) => (
  <p className="mt-1 text-sm text-muted">
    <bdi>{children}</bdi>
  </p>
);

/** For an MCP server that runs on this computer. */
function LocalSetup() {
  const { t } = useTranslation(["settings", "common"]);
  const tRef = useRef(t);
  tRef.current = t;
  const [config, setConfig] = useState<McpConfig | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<McpConfig>("/api/backup/mcp-config").then(setConfig, (cause) =>
      setError(errorText(tRef.current, cause, tRef.current("mcp.loadFailed"))),
    );
  }, []);

  if (error) {
    return (
      <p role="alert" className="px-1 text-sm text-red-700 dark:text-red-400">
        <bdi>{error}</bdi>
      </p>
    );
  }
  if (!config) return <p className="px-1 text-sm text-muted">{t("common:labels.loading")}</p>;

  const { nodePath, serverPath, isBuilt, dbPath } = config;
  const server = { command: nodePath, args: [serverPath], ...(dbPath && { env: { LIFEOS_DB_PATH: dbPath } }) };
  const json = JSON.stringify({ mcpServers: { lifeos: server } }, null, 2);
  const envFlag = dbPath ? ` -e "LIFEOS_DB_PATH=${dbPath}"` : "";
  const command = `claude mcp add lifeos --scope user${envFlag} -- "${nodePath}" "${serverPath}"`;

  return (
    <div className="divide-y divide-line px-1">
      <div className="pb-4">
        <Hint>{t("mcp.localIntro", { app: APP_NAME })}</Hint>
        {!isBuilt && (
          <div role="status">
            <p className="mt-3 text-sm font-medium">
              <bdi>{t("mcp.notBuilt", { app: APP_NAME })}</bdi>
            </p>
            <Snippet label={t("mcp.terminal")} code="npm run build:mcp" />
          </div>
        )}
      </div>
      <Client title="Claude Desktop">
        <Hint>{t("mcp.claudeDesktopLocal")}</Hint>
        <Snippet label="claude_desktop_config.json" code={json} />
      </Client>
      <Client title="Claude Code">
        <Hint>{t("mcp.claudeCodeHint", { app: APP_NAME })}</Hint>
        <Snippet label={t("mcp.terminal")} code={command} />
        <Snippet label=".mcp.json" code={json} />
      </Client>
      <Client title="agy (Antigravity)">
        <Hint>{t("mcp.agyLocal")}</Hint>
        <Snippet label="mcp_config.json" code={json} />
      </Client>
    </div>
  );
}

const KEY_PLACEHOLDER = "YOUR_MCP_API_KEY";
const URL_PLACEHOLDER = "https://your-app.vercel.app";

/** For the MCP endpoint of a deployed LifeOS. */
function RemoteSetup({ origin }: { origin: string }) {
  const { t } = useTranslation("settings");
  const [key, setKey] = useState("");
  const url = `${origin}/api/mcp`;
  const authorization = `Bearer ${key.trim() || KEY_PLACEHOLDER}`;
  const toJson = (server: object) => JSON.stringify({ mcpServers: { lifeos: server } }, null, 2);

  // The header goes through env because some clients on Windows split arguments at spaces.
  const bridge = toJson({
    command: "npx",
    args: ["-y", "mcp-remote", url, "--header", "Authorization:${AUTH_HEADER}"],
    env: { AUTH_HEADER: authorization },
  });
  const direct = toJson({ type: "http", url, headers: { Authorization: authorization } });
  const command = `claude mcp add --transport http --scope user lifeos ${url} --header "Authorization: ${authorization}"`;

  return (
    <div className="divide-y divide-line px-1">
      <div className="pb-4">
        <Hint>{t("mcp.remoteIntro", { app: APP_NAME })}</Hint>
        <label htmlFor="mcp-key" className="mt-3 block text-sm font-medium">
          {t("mcp.apiKeyLabel")}
        </label>
        <p id="mcp-key-help" className="mt-1 text-xs text-muted">
          {t("mcp.apiKeyHelp")}
        </p>
        <input
          id="mcp-key"
          type="password"
          dir="ltr"
          autoComplete="off"
          aria-describedby="mcp-key-help"
          placeholder={KEY_PLACEHOLDER}
          value={key}
          onChange={(event) => setKey(event.target.value)}
          className="mt-2 h-10 w-full rounded-lg border border-line bg-bg px-3 text-sm"
        />
        {origin === URL_PLACEHOLDER && <Hint>{t("mcp.replaceUrlHint", { url: URL_PLACEHOLDER })}</Hint>}
      </div>
      <Client title="Claude Desktop">
        <Hint>{t("mcp.claudeDesktopRemote")}</Hint>
        <Snippet label="claude_desktop_config.json" code={bridge} />
      </Client>
      <Client title="Claude Code">
        <Hint>{t("mcp.claudeCodeHint", { app: APP_NAME })}</Hint>
        <Snippet label={t("mcp.terminal")} code={command} />
        <Snippet label=".mcp.json" code={direct} />
      </Client>
      <Client title="agy (Antigravity)">
        <Hint>{t("mcp.agyRemote")}</Hint>
        <Snippet label="mcp_config.json" code={bridge} />
      </Client>
    </div>
  );
}

const MODES = [
  { value: "local", labelKey: "mcp.modeLocal" },
  { value: "remote", labelKey: "mcp.modeRemote" },
] as const;

/** Ready-to-copy MCP configuration for each supported client. isLocal: the app is opened on its own computer. */
export function McpSetupTab({ isLocal }: { isLocal: boolean }) {
  const { t } = useTranslation("settings");
  const [mode, setMode] = useState<(typeof MODES)[number]["value"]>(isLocal ? "local" : "remote");
  const [origin, setOrigin] = useState(URL_PLACEHOLDER);

  useEffect(() => {
    if (!isLocal) setOrigin(window.location.origin);
  }, [isLocal]);

  return (
    <>
      <fieldset className="mb-4 flex w-fit rounded-lg border border-line bg-bg p-1">
        <legend className="sr-only">{t("mcp.whereRuns", { app: APP_NAME })}</legend>
        {MODES.map(({ value, labelKey }) => (
          <label
            key={value}
            className="cursor-pointer rounded-md px-3 py-1.5 text-sm text-muted has-checked:bg-accent has-checked:text-on-accent has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent-fg"
          >
            <input
              type="radio"
              name="mcp-mode"
              className="sr-only"
              checked={mode === value}
              onChange={() => setMode(value)}
            />
            {t(labelKey)}
          </label>
        ))}
      </fieldset>
      {mode === "remote" && <RemoteSetup origin={origin} />}
      {mode === "local" && isLocal && <LocalSetup />}
      {mode === "local" && !isLocal && <Hint>{t("mcp.openLocally", { app: APP_NAME })}</Hint>}
    </>
  );
}
