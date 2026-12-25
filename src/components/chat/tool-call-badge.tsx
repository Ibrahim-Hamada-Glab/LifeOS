"use client";

import {
  AlertCircle,
  BookOpen,
  CalendarCheck2,
  CheckCircle2,
  ChevronDown,
  FileText,
  FolderKanban,
  Inbox,
  ListChecks,
  Loader2,
  Repeat,
  Search,
  Timer,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { StoredToolCall } from "@/app/api/chat/_lib/types";

export type PendingToolCall = {
  id: string;
  name: string;
  args: Record<string, unknown>;
  label: string;
  kind: "read" | "write";
};

function toolIcon(name: string): LucideIcon {
  if (name.includes("inbox")) return Inbox;
  if (name.includes("focus")) return Timer;
  if (name.includes("task")) return ListChecks;
  if (name.includes("note")) return FileText;
  if (name.includes("project")) return FolderKanban;
  if (name.includes("habit")) return Repeat;
  if (name.includes("journal")) return BookOpen;
  if (name.includes("search")) return Search;
  if (name.includes("today")) return CalendarCheck2;
  return Wrench;
}

export function PendingToolBadge({ tool }: { tool: PendingToolCall }) {
  return (
    <div className="inline-flex max-w-full items-center gap-2 rounded-lg border border-accent/30 bg-indigo-500/10 px-2.5 py-1.5 text-xs text-accent-fg">
      <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
      <span className="truncate" dir="auto">
        {tool.label}
      </span>
    </div>
  );
}

export function ToolCallBadge({ toolCall }: { toolCall: StoredToolCall }) {
  const { t } = useTranslation("chat");
  const [expanded, setExpanded] = useState(false);
  const Icon = toolCall.ok ? (toolCall.kind === "write" ? CheckCircle2 : toolIcon(toolCall.name)) : AlertCircle;

  const tone = !toolCall.ok
    ? "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-400"
    : toolCall.kind === "write"
      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
      : "border-line bg-bg text-muted hover:text-fg";

  return (
    <div className="max-w-full">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
        className={`inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-1 text-start text-xs font-medium transition-colors ${tone}`}
      >
        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate" dir="auto">
          <bdi>{toolCall.summary}</bdi>
        </span>
        <ChevronDown
          className={`size-3 shrink-0 opacity-70 transition-transform ${expanded ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>

      {expanded && (
        <div
          dir="ltr"
          className="mt-1.5 max-w-full overflow-x-auto rounded-lg border border-line bg-bg p-2.5 text-xs text-muted"
        >
          <div className="mb-1 flex items-center justify-between gap-2 font-mono text-[11px] text-fg">
            <span>{toolCall.name}</span>
            <span className={toolCall.ok ? "text-emerald-500" : "text-red-500"}>
              {toolCall.ok ? t(`toolBadge.${toolCall.kind}`) : t("toolBadge.error")}
            </span>
          </div>
          {Object.keys(toolCall.args ?? {}).length > 0 && (
            <pre className="whitespace-pre-wrap break-all font-mono text-[11px] text-muted">
              {JSON.stringify(toolCall.args, null, 2)}
            </pre>
          )}
          {toolCall.error && (
            <p className="mt-1.5 text-red-700 dark:text-red-400">{toolCall.error}</p>
          )}
        </div>
      )}
    </div>
  );
}
