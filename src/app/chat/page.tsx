import type { Metadata } from "next";
import { countChatSessions, getChatSession, listChatSessions } from "@/app/api/chat/_lib/sessions";
import type { ChatContext } from "@/app/api/chat/_lib/types";
import { resolveInitialSessions } from "@/components/chat/chat-client";
import { NotFoundError } from "@/services/errors";
import { ChatWorkspace } from "./chat-workspace";

export const metadata: Metadata = { title: "AI Chat" };

type ChatPageProps = {
  searchParams: Promise<{
    session?: string;
    noteId?: string;
    projectId?: string;
  }>;
};

export default async function ChatPage({ searchParams }: ChatPageProps) {
  const params = await searchParams;
  const pageSessions = listChatSessions();
  const totalCount = countChatSessions();
  const requestedId = typeof params.session === "string" ? params.session : null;

  const initial = resolveInitialSessions(pageSessions, requestedId, (id) => {
    try {
      return getChatSession(id);
    } catch (error) {
      if (error instanceof NotFoundError) return null;
      throw error;
    }
  });

  const initialContext: ChatContext | undefined =
    params.noteId || params.projectId
      ? {
          noteId: params.noteId ?? null,
          projectId: params.projectId ?? null,
        }
      : undefined;

  return (
    <ChatWorkspace
      initialSessions={initial.sessions}
      initialTotalCount={totalCount}
      initialLoadedOffset={initial.loadedOffset}
      initialPinnedSessionId={initial.pinnedSessionId}
      initialSessionId={initial.initialSessionId}
      initialContext={initialContext}
    />
  );
}
