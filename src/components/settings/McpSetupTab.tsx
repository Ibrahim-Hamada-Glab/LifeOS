"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { McpConfig } from "@/app/api/backup/mcp-config/route";
import { apiFetch } from "@/lib/client-api";

const COPIED_MS = 2000;

function Snippet({ label, code }: { label: string; code: string }) {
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

  return (
    <div className="mt-3 overflow-hidden rounded-lg border border-line bg-bg">
      <div className="flex items-center justify-between gap-3 border-b border-line px-3 py-1.5">
        <span className="min-w-0 text-xs break-all text-muted">
          <bdi>{label}</bdi>
        </span>
        <button
          type="button"
          aria-label={`Copy ${label}`}
          className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-accent-fg hover:bg-surface"
          onClick={copy}
        >
          <span aria-live="polite">{{ idle: "Copy", copied: "Copied", failed: "Copy failed" }[status]}</span>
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

/** Ready-to-copy MCP configuration for each supported client. */
export function McpSetupTab() {
  const [config, setConfig] = useState<McpConfig | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<McpConfig>("/api/backup/mcp-config").then(setConfig, (cause: Error) => setError(cause.message));
  }, []);

  if (error) {
    return (
      <p role="alert" className="px-1 text-sm text-red-600 dark:text-red-400">
        <bdi>{error}</bdi>
      </p>
    );
  }
  if (!config) return <p className="px-1 text-sm text-muted">Loading…</p>;

  const { nodePath, serverPath, isBuilt, dbPath } = config;
  const server = { command: nodePath, args: [serverPath], ...(dbPath && { env: { LIFEOS_DB_PATH: dbPath } }) };
  const json = JSON.stringify({ mcpServers: { lifeos: server } }, null, 2);
  const envFlag = dbPath ? ` -e "LIFEOS_DB_PATH=${dbPath}"` : "";
  const command = `claude mcp add lifeos --scope user${envFlag} -- "${nodePath}" "${serverPath}"`;

  return (
    <div className="divide-y divide-line px-1">
      <div className="pb-4">
        <Hint>
          Let AI agents on this computer read and update your LifeOS data. If a config file already lists other servers,
          add only the lifeos entry to its mcpServers.
        </Hint>
        {!isBuilt && (
          <div role="status">
            <p className="mt-3 text-sm font-medium">
              <bdi>The MCP server is not built yet. Run this in the LifeOS folder first:</bdi>
            </p>
            <Snippet label="Terminal" code="npm run build:mcp" />
          </div>
        )}
      </div>
      <Client title="Claude Desktop">
        <Hint>Open Settings → Developer → Edit Config, paste this, then restart Claude Desktop.</Hint>
        <Snippet label="claude_desktop_config.json" code={json} />
      </Client>
      <Client title="Claude Code">
        <Hint>Run the command to add LifeOS to every project, or save the file in one project’s folder.</Hint>
        <Snippet label="Terminal" code={command} />
        <Snippet label=".mcp.json" code={json} />
      </Client>
      <Client title="agy (Antigravity)">
        <Hint>Save this in .gemini/config/mcp_config.json in your home folder, then restart agy.</Hint>
        <Snippet label="mcp_config.json" code={json} />
      </Client>
    </div>
  );
}
