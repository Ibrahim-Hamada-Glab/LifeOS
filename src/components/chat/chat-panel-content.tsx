"use client";

import { ExternalLink, MessageSquarePlus, Settings, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ChatContext, ChatSessionDTO } from "@/app/api/chat/_lib/types";
import { AiSettingsTab } from "@/components/settings/AiSettingsTab";
import { errorText } from "@/i18n/error-text";
import { fetchChatSessions, upsertSessionList } from "./chat-client";
import { ChatThreadView } from "./chat-thread-view";

type ChatPanelContentProps = {
  /** Id for the heading, so the surrounding panel can be labelled by it. */
  titleId: string;
  sessionId: string | null;
  onSessionIdChange: (sessionId: string | null) => void;
  onClose: () => void;
  closeTitle: string;
  shortcutHint?: string;
  context?: ChatContext;
};

/** A narrow chat with its own header and thread picker. Mount it only while the panel is open. */
export function ChatPanelContent({
  titleId,
  sessionId,
  onSessionIdChange,
  onClose,
  closeTitle,
  shortcutHint,
  context,
}: ChatPanelContentProps) {
  const { t } = useTranslation(["chat", "shell"]);
  const tRef = useRef(t);
  tRef.current = t;
  const [sessions, setSessions] = useState<ChatSessionDTO[]>([]);
  const [sessionsError, setSessionsError] = useState("");
  const [showSettings, setShowSettings] = useState(false);

  useEffect(() => {
    let active = true;
    fetchChatSessions()
      .then((loaded) => {
        if (active) setSessions(loaded);
      })
      .catch((cause) => {
        if (active) setSessionsError(errorText(tRef.current, cause, tRef.current("panel.loadThreadsError")));
      });
    return () => {
      active = false;
    };
  }, []);

  const handleSessionChange = useCallback(
    (nextId: string, title: string, created: boolean) => {
      if (created) onSessionIdChange(nextId);
      setSessionsError("");
      setSessions((prev) => upsertSessionList(prev, nextId, title));
    },
    [onSessionIdChange],
  );

  const handleSessionMissing = useCallback(() => {
    setSessionsError(tRef.current("panel.deletedThreadError"));
    setSessions((prev) => prev.filter((session) => session.id !== sessionId));
    onSessionIdChange(null);
  }, [onSessionIdChange, sessionId]);

  function selectSession(id: string | null) {
    setSessionsError("");
    onSessionIdChange(id);
  }

  return (
    <>
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line bg-surface ps-4 pe-2">
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles className="size-4 shrink-0 text-accent-fg" aria-hidden="true" />
          <h2 id={titleId} className="truncate text-sm font-semibold">
            {t("shell:nav.chat")}
          </h2>
          {shortcutHint && (
            <kbd className="hidden rounded border border-line bg-bg px-1.5 py-0.5 font-sans text-[11px] text-muted sm:inline">
              {shortcutHint}
            </kbd>
          )}
        </div>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            aria-label={t("panel.newChat")}
            title={t("panel.newChat")}
            onClick={() => {
              selectSession(null);
              setShowSettings(false);
            }}
            className="grid size-9 place-items-center rounded-lg text-muted hover:bg-indigo-500/10 hover:text-fg"
          >
            <MessageSquarePlus className="size-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-label={t("panel.aiSettings")}
            aria-pressed={showSettings}
            title={t("panel.aiSettings")}
            onClick={() => setShowSettings((current) => !current)}
            className="grid size-9 place-items-center rounded-lg text-muted hover:bg-indigo-500/10 hover:text-fg aria-pressed:bg-indigo-500/15 aria-pressed:text-accent-fg"
          >
            <Settings className="size-4" aria-hidden="true" />
          </button>

          <Link
            href={sessionId ? `/chat?session=${encodeURIComponent(sessionId)}` : "/chat"}
            aria-label={t("panel.openFullPage")}
            title={t("panel.openFullPage")}
            onClick={onClose}
            className="grid size-9 place-items-center rounded-lg text-muted hover:bg-indigo-500/10 hover:text-fg"
          >
            <ExternalLink className="size-4" aria-hidden="true" />
          </Link>

          <button
            type="button"
            aria-label={t("panel.closeChat")}
            title={closeTitle}
            onClick={onClose}
            className="grid size-9 place-items-center rounded-lg text-muted hover:bg-indigo-500/10 hover:text-fg"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>
      </header>

      {!showSettings && (sessions.length > 0 || sessionsError) && (
        <div className="shrink-0 space-y-1 border-b border-line bg-surface/60 px-3 py-2">
          {sessionsError && (
            <p role="alert" className="text-xs text-red-700 dark:text-red-400">
              {sessionsError}
            </p>
          )}
          {sessions.length > 0 && (
            <div className="flex items-center gap-2">
              <label htmlFor={`${titleId}-thread`} className="sr-only">
                {t("panel.switchThreadLabel")}
              </label>
              <select
                id={`${titleId}-thread`}
                value={sessionId ?? ""}
                onChange={(event) => selectSession(event.target.value || null)}
                dir="auto"
                className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-bg px-2.5 text-xs text-fg"
              >
                <option value="">{t("newConversation")}</option>
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.title === "New chat" ? t("newChat") : s.title}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {showSettings ? (
        <div className="flex-1 overflow-y-auto p-4">
          <AiSettingsTab onSaved={() => setShowSettings(false)} />
        </div>
      ) : (
        <ChatThreadView
          sessionId={sessionId}
          onSessionChange={handleSessionChange}
          onSessionMissing={handleSessionMissing}
          externalContext={context}
          compact
          autoFocusInput
          onOpenSettings={() => setShowSettings(true)}
        />
      )}
    </>
  );
}
