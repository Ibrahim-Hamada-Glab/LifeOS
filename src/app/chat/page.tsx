import type { Metadata } from "next";
import { countChatSessions, getChatSession, listChatSessions } from "@/app/api/chat/_lib/sessions";
import type { ChatContext } from "@/app/api/chat/_lib/types";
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
  const sessions = listChatSessions();
  const totalCount = countChatSessions();

  const requestedId = typeof params.session === "string" ? params.session : null;
  let validRequested: string | null = null;
  if (requestedId) {
    if (sessions.some((s) => s.id === requestedId)) {
      validRequested = requestedId;
    } else {
      // Allow direct URLs to chats older than the initial page window.
      try {
        const olderSession = getChatSession(requestedId);
        sessions.push(olderSession);
        validRequested = olderSession.id;
      } catch (error) {
        if (!(error instanceof NotFoundError)) throw error;
      }
    }
  }
  const initialSessionId = validRequested ?? sessions[0]?.id ?? null;

  const initialContext: ChatContext | undefined =
    params.noteId || params.projectId
      ? {
          noteId: params.noteId ?? null,
          projectId: params.projectId ?? null,
        }
      : undefined;

  return (
    <ChatWorkspace
      initialSessions={sessions}
      initialTotalCount={totalCount}
      initialSessionId={initialSessionId}
      initialContext={initialContext}
    />
  );
}
