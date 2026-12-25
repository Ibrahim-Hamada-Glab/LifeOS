import type { Metadata } from "next";
import { listChatSessions } from "@/app/api/chat/_lib/sessions";
import type { ChatContext } from "@/app/api/chat/_lib/types";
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

  const requestedId = typeof params.session === "string" ? params.session : null;
  const validRequested = requestedId && sessions.some((s) => s.id === requestedId) ? requestedId : null;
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
      initialSessionId={initialSessionId}
      initialContext={initialContext}
    />
  );
}
