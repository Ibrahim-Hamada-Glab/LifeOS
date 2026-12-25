"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useId, useMemo, useState } from "react";
import type { ChatContext } from "@/app/api/chat/_lib/types";
import { ChatPanelContent } from "@/components/chat/chat-panel-content";
import { useShell } from "./shell-context";

/** Remembers the panel's chat for this browser tab, so it is still there after a refresh. */
const SESSION_KEY = "lifeos:chat-panel-session";

export function ChatPanel() {
  const { toggleChat } = useShell();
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
      <ChatPanelContent
        titleId={titleId}
        sessionId={sessionId}
        onSessionIdChange={changeSession}
        onClose={toggleChat}
        closeTitle="Close"
        context={context}
      />
    </aside>
  );
}
