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

export function fetchChatSessions(): Promise<ChatSessionDTO[]> {
  return apiFetch<ChatSessionDTO[]>("/api/chat/sessions");
}

export function fetchChatSessionDetail(id: string): Promise<{
  session: ChatSessionDTO;
  messages: ChatMessageDTO[];
}> {
  return apiFetch(`/api/chat/sessions/${encodeURIComponent(id)}`);
}

export function createChatSession(title?: string): Promise<ChatSessionDTO> {
  return apiFetch<ChatSessionDTO>("/api/chat/sessions", {
    method: "POST",
    body: title ? { title } : {},
  });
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
    apiFetch<NoteOption[]>("/api/pages").catch(() => []),
    apiFetch<ProjectOption[]>("/api/projects").catch(() => []),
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

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let dataLines: string[] = [];

  const dispatchFrame = () => {
    if (dataLines.length === 0) return;
    const raw = dataLines.join("\n").trim();
    dataLines = [];
    if (!raw || raw === "[DONE]") return;
    try {
      const event = JSON.parse(raw) as ChatStreamEvent;
      params.onEvent(event);
    } catch {
      // Ignore malformed SSE comments or non-JSON keepalives
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let idx = buffer.indexOf("\n");
      while (idx !== -1) {
        const line = buffer.slice(0, idx).replace(/\r$/, "");
        buffer = buffer.slice(idx + 1);
        if (line === "") {
          dispatchFrame();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trimStart());
        }
        idx = buffer.indexOf("\n");
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const line of buffer.split(/\r?\n/)) {
        if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
      }
    }
    dispatchFrame();
  } finally {
    reader.releaseLock();
  }
}
