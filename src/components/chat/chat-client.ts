import { iterateSseFrames } from "@/app/api/chat/_lib/sse";
import type {
  ChatContext,
  ChatMessageDTO,
  ChatSessionDTO,
  ChatStreamEvent,
  PublicAiSettings,
} from "@/app/api/chat/_lib/types";
import { apiFetch } from "@/lib/client-api";

export type NoteOption = {
  id: string;
  title: string;
  icon: string | null;
  projectId: string | null;
};

export type ProjectOption = {
  id: string;
  title: string;
  status: string;
  color: string;
};

/** Inserts or promotes a chat session to the top of the list with an updated timestamp. */
export function upsertSessionList(
  sessions: ChatSessionDTO[],
  sessionId: string,
  title: string,
  now = new Date().toISOString(),
): ChatSessionDTO[] {
  const existing = sessions.find((s) => s.id === sessionId);
  const entry: ChatSessionDTO = existing
    ? { ...existing, title, updatedAt: now }
    : { id: sessionId, title, createdAt: now, updatedAt: now };
  return [entry, ...sessions.filter((s) => s.id !== sessionId)];
}

export function fetchChatSessions(): Promise<ChatSessionDTO[]> {
  return apiFetch<ChatSessionDTO[]>("/api/chat/sessions");
}

export async function fetchChatSessionsPage(
  limit: number,
  offset: number,
): Promise<{ sessions: ChatSessionDTO[]; totalCount: number; hasMore: boolean }> {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  const response = await fetch(`/api/chat/sessions?${params}`);
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw new Error(failure?.error ?? `Could not load chats (${response.status})`);
  }
  const sessions = (await response.json()) as ChatSessionDTO[];
  const totalHeader = Number(response.headers.get("X-Total-Count"));
  const totalCount = Number.isFinite(totalHeader) && totalHeader >= 0 ? totalHeader : offset + sessions.length;
  const hasMore = response.headers.get("X-Has-More") === "true";
  return { sessions, totalCount, hasMore };
}

export function fetchChatSessionDetail(id: string): Promise<{
  session: ChatSessionDTO;
  messages: ChatMessageDTO[];
}> {
  return apiFetch(`/api/chat/sessions/${encodeURIComponent(id)}`);
}

export function renameChatSession(id: string, title: string): Promise<ChatSessionDTO> {
  return apiFetch<ChatSessionDTO>(`/api/chat/sessions/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: { title },
  });
}

export async function deleteChatSession(id: string): Promise<void> {
  const response = await fetch(`/api/chat/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!response.ok && response.status !== 204) {
    const failure = await response.json().catch(() => null);
    throw new Error(failure?.error ?? `Could not delete chat (${response.status})`);
  }
}

export function fetchAiSettings(): Promise<PublicAiSettings> {
  return apiFetch<PublicAiSettings>("/api/chat/settings");
}

export async function fetchWorkspaceContextOptions(): Promise<{
  notes: NoteOption[];
  projects: ProjectOption[];
}> {
  const [notes, projects] = await Promise.all([
    apiFetch<NoteOption[]>("/api/pages"),
    apiFetch<ProjectOption[]>("/api/projects"),
  ]);
  return { notes, projects };
}

/** Sends a chat message to POST /api/chat and parses every streamed SSE event in order. */
export async function streamChatMessage(params: {
  sessionId?: string | null;
  message: string;
  context?: ChatContext | null;
  signal?: AbortSignal;
  onEvent: (event: ChatStreamEvent) => void;
}): Promise<void> {
  const payload: Record<string, unknown> = {
    message: params.message,
  };
  if (params.sessionId) payload.sessionId = params.sessionId;
  if (params.context && (params.context.noteId || params.context.projectId || params.context.pathname)) {
    payload.context = {
      noteId: params.context.noteId ?? null,
      projectId: params.context.projectId ?? null,
      pathname: params.context.pathname ?? null,
    };
  }

  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: params.signal,
  });

  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    throw new Error(failure?.error ?? `Chat request failed (${response.status})`);
  }

  if (!response.body) {
    throw new Error("The server returned an empty stream.");
  }

  for await (const frame of iterateSseFrames(response.body)) {
    const raw = frame.data.trim();
    if (!raw || raw === "[DONE]") continue;
    try {
      const event = JSON.parse(raw) as ChatStreamEvent;
      params.onEvent(event);
    } catch {
      // Ignore non-JSON SSE keepalives
    }
  }
}
