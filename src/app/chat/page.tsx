import type { Metadata } from "next";
import { countChatSessions, getChatSession, listChatSessions } from "@/app/api/chat/_lib/sessions";
import type { ChatContext, ChatSessionDTO } from "@/app/api/chat/_lib/types";
import { resolveInitialSessions } from "@/components/chat/chat-client";
import { GuestPlaceholder } from "@/components/guest-placeholder";
import { getServerT } from "@/i18n/server";
import { isGuest } from "@/lib/tenant";
import { NotFoundError } from "@/services/errors";
import { ChatWorkspace } from "./chat-workspace";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT("shell");
  return { title: t("nav.chat") };
}

type ChatPageProps = {
  searchParams: Promise<{
    session?: string;
    noteId?: string;
    projectId?: string;
  }>;
};

export default async function ChatPage({ searchParams }: ChatPageProps) {
  if (await isGuest()) {
    const t = await getServerT("shell");
    return <GuestPlaceholder feature={t("nav.chat")} />;
  }
  const params = await searchParams;
  const [pageSessions, totalCount] = await Promise.all([listChatSessions(), countChatSessions()]);
  const requestedId = typeof params.session === "string" ? params.session : null;

  // An older session outside the first page has to be loaded on its own.
  let requested: ChatSessionDTO | null = null;
  if (requestedId && !pageSessions.some((session) => session.id === requestedId)) {
    try {
      requested = await getChatSession(requestedId);
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
    }
  }
  const initial = resolveInitialSessions(pageSessions, requestedId, () => requested);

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
