"use client";

import { X } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ChatContext } from "@/app/api/chat/_lib/types";
import { ChatPanelContent } from "@/components/chat/chat-panel-content";
import { GuestPlaceholder } from "@/components/guest-placeholder";
import { useShell } from "./shell-context";

/** Remembers the panel's chat for this browser tab, so it is still there after a refresh. */
const SESSION_KEY = "lifeos:chat-panel-session";

export function ChatPanel() {
  const { t } = useTranslation(["shell", "common"]);
  const { isGuest, toggleChat } = useShell();
  const titleId = useId();
  const pathname = usePathname();
  const openItemId = useSearchParams().get("id");
  // The panel only mounts after a click, so sessionStorage is always available here.
  const [sessionId, setSessionId] = useState(() => sessionStorage.getItem(SESSION_KEY));

  const changeSession = useCallback((id: string | null) => {
    setSessionId(id);
    if (id) sessionStorage.setItem(SESSION_KEY, id);
    else sessionStorage.removeItem(SESSION_KEY);
  }, []);

  const context = useMemo<ChatContext>(
    () => ({
      noteId: pathname === "/notes" ? openItemId : null,
      projectId: pathname === "/projects" ? openItemId : null,
    }),
    [pathname, openItemId],
  );

  return (
    <aside
      aria-labelledby={titleId}
      className="fixed inset-y-0 end-0 z-20 flex w-full flex-col border-s border-line bg-surface sm:w-96 lg:static lg:shrink-0"
    >
      {isGuest ? (
        <>
          <header className="flex h-14 shrink-0 items-center justify-between border-b border-line px-4">
            <h2 id={titleId} className="text-sm font-semibold">
              {t("nav.chat")}
            </h2>
            <button
              type="button"
              aria-label={t("common:actions.close")}
              onClick={toggleChat}
              className="rounded-lg p-2 text-muted hover:text-fg"
            >
              <X className="size-5" aria-hidden="true" />
            </button>
          </header>
          <GuestPlaceholder feature={t("nav.chat")} />
        </>
      ) : (
        <ChatPanelContent
          titleId={titleId}
          sessionId={sessionId}
          onSessionIdChange={changeSession}
          onClose={toggleChat}
          closeTitle={t("common:actions.close")}
          context={context}
        />
      )}
    </aside>
  );
}
