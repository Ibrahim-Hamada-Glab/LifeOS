import { iterateSseFrames } from "@/app/api/chat/_lib/sse";
import {
  DEFAULT_SESSION_LIST_LIMIT,
  type ChatContext,
  type ChatMessageDTO,
  type ChatSessionDTO,
  type ChatStreamEvent,
  type PublicAiSettings,
} from "@/app/api/chat/_lib/types";
import { apiFetch, fetchAll } from "@/lib/client-api";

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

export type ChatSessionsPage = {
  sessions: ChatSessionDTO[];
  totalCount: number;
  hasMore: boolean;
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

/** Resolves initial page state while keeping server offset separate from any deep-linked older session. */
export function resolveInitialSessions(
  pageSessions: ChatSessionDTO[],
  requestedId: string | null,
  lookupSession: (id: string) => ChatSessionDTO | null,
): {
  sessions: ChatSessionDTO[];
  initialSessionId: string | null;
  loadedOffset: number;
  pinnedSessionId: string | null;
} {
  const loadedOffset = pageSessions.length;
  if (!requestedId) {
    return {
      sessions: pageSessions,
      initialSessionId: pageSessions[0]?.id ?? null,
      loadedOffset,
      pinnedSessionId: null,
    };
  }
  if (pageSessions.some((s) => s.id === requestedId)) {
    return {
      sessions: pageSessions,
      initialSessionId: requestedId,
      loadedOffset,
      pinnedSessionId: null,
    };
  }
  const older = lookupSession(requestedId);
  if (older) {
    return {
      sessions: [...pageSessions, older],
      initialSessionId: older.id,
      loadedOffset,
      pinnedSessionId: older.id,
    };
  }
  return {
    sessions: pageSessions,
    initialSessionId: pageSessions[0]?.id ?? null,
    loadedOffset,
    pinnedSessionId: null,
  };
}

export type SessionListState = {
  sessions: ChatSessionDTO[];
  totalCount: number;
  loadedOffset: number;
  pinnedSessionId: string | null;
};

/** Appends a newly fetched DB page cleanly, placing any previously pinned older session in its real position. */
export function appendSessionPage(
  current: ChatSessionDTO[],
  nextPage: ChatSessionDTO[],
  pinnedSessionId: string | null,
): { sessions: ChatSessionDTO[]; pinnedSessionId: string | null } {
  const nextIds = new Set(nextPage.map((s) => s.id));
  const pinnedNowInPage = pinnedSessionId !== null && nextIds.has(pinnedSessionId);
  // Keep any still-unreached pinned session at the tail so contiguous DB rows remain ordered.
  const pinnedItem =
    pinnedSessionId && !pinnedNowInPage ? current.find((s) => s.id === pinnedSessionId) ?? null : null;
  const base = current.filter((s) => s.id !== pinnedSessionId && !nextIds.has(s.id));
  const merged = [...base, ...nextPage];
  if (pinnedItem) merged.push(pinnedItem);
  return {
    sessions: merged,
    pinnedSessionId: pinnedItem ? pinnedItem.id : null,
  };
}

/** Pure state transition when a chat session is created or updated (safe against repeated callbacks). */
export function applySessionUpdate(
  state: SessionListState,
  sessionId: string,
  title: string,
  created: boolean,
  now = new Date().toISOString(),
): SessionListState {
  const sessions = upsertSessionList(state.sessions, sessionId, title, now);
  if (created) {
    return {
      sessions,
      totalCount: state.totalCount + 1,
      loadedOffset: state.loadedOffset + 1,
      pinnedSessionId: state.pinnedSessionId,
    };
  }
  if (state.pinnedSessionId === sessionId) {
    // Updating a pinned older session moves it to updatedAt DESC position 0 (now inside the loaded prefix).
    return {
      sessions,
      totalCount: state.totalCount,
      loadedOffset: state.loadedOffset + 1,
      pinnedSessionId: null,
    };
  }
  return { ...state, sessions };
}

/** Pure state transition when appending the next server page of older sessions. */
export function applySessionPage(
  state: SessionListState,
  nextPage: ChatSessionDTO[],
  totalCount: number,
): SessionListState {
  const merged = appendSessionPage(state.sessions, nextPage, state.pinnedSessionId);
  return {
    sessions: merged.sessions,
    totalCount,
    loadedOffset: state.loadedOffset + nextPage.length,
    pinnedSessionId: merged.pinnedSessionId,
  };
}

/** Pure state transition when deleting a session from the sidebar. */
export function applySessionDelete(state: SessionListState, deletedId: string): SessionListState {
  const wasPinned = state.pinnedSessionId === deletedId;
  return {
    sessions: state.sessions.filter((s) => s.id !== deletedId),
    totalCount: Math.max(0, state.totalCount - 1),
    loadedOffset: wasPinned ? state.loadedOffset : Math.max(0, state.loadedOffset - 1),
    pinnedSessionId: wasPinned ? null : state.pinnedSessionId,
  };
}

export type RefreshSessionListResult = {
  nextState: SessionListState;
  /** Set only when the active chat was confirmed deleted (404) and is still selected. */
  fallbackActiveId?: string | null;
  error: string;
};

/** Coordinates monotonic request sequence numbers and re-running an interrupted refresh. */
export function createRefreshCoordinator() {
  let seq = 0;
  let refreshPending = false;
  return {
    startRefresh(): number {
      refreshPending = true;
      return ++seq;
    },
    startLoadMore(): number {
      return ++seq;
    },
    isCurrent(token: number): boolean {
      return token === seq;
    },
    finishRefresh(token: number): boolean {
      if (token !== seq) return false;
      refreshPending = false;
      return true;
    },
    /** Invalidates any in-flight list request and reports whether an interrupted refresh must re-run. */
    invalidate(): { shouldRerunRefresh: boolean } {
      seq++;
      return { shouldRerunRefresh: refreshPending };
    },
  };
}

function toListState(
  loaded: ChatSessionDTO[],
  totalCount: number,
  pinnedSession?: ChatSessionDTO | null,
): SessionListState {
  if (pinnedSession && !loaded.some((s) => s.id === pinnedSession.id)) {
    const resolved = resolveInitialSessions(loaded, pinnedSession.id, () => pinnedSession);
    return {
      sessions: resolved.sessions,
      totalCount,
      loadedOffset: resolved.loadedOffset,
      pinnedSessionId: resolved.pinnedSessionId,
    };
  }
  return {
    sessions: loaded,
    totalCount,
    loadedOffset: loaded.length,
    pinnedSessionId: null,
  };
}

/** Preserves an active session outside page 0 from prior state if still selected. */
function preserveActiveInPage(
  loaded: ChatSessionDTO[],
  totalCount: number,
  activeId: string | null,
  prevState: SessionListState,
): SessionListState {
  const existing = activeId ? (prevState.sessions.find((s) => s.id === activeId) ?? null) : null;
  return toListState(loaded, totalCount, existing);
}

/**
 * Refreshes page 0 of saved sessions while preserving or verifying an active chat outside the first page.
 * Handles 404 fallback, non-404 error preservation, and concurrent selection changes safely.
 */
export async function refreshSessionList(params: {
  getLatestState: () => SessionListState;
  getLatestActiveSessionId: () => string | null;
  loadPage: () => Promise<ChatSessionsPage>;
  loadSessionDetail: (id: string) => Promise<{ session: ChatSessionDTO }>;
}): Promise<RefreshSessionListResult> {
  const { sessions: loaded, totalCount } = await params.loadPage();
  const baseState = toListState(loaded, totalCount);

  const targetActiveId = params.getLatestActiveSessionId();
  if (!targetActiveId || loaded.some((s) => s.id === targetActiveId)) {
    return { nextState: baseState, error: "" };
  }

  try {
    const { session: activeDetail } = await params.loadSessionDetail(targetActiveId);
    const latestActiveId = params.getLatestActiveSessionId();
    const nextState =
      latestActiveId === targetActiveId
        ? toListState(loaded, totalCount, activeDetail)
        : preserveActiveInPage(loaded, totalCount, latestActiveId, params.getLatestState());
    return { nextState, error: "" };
  } catch (detailError) {
    const msg = detailError instanceof Error ? detailError.message : "";
    const latestActiveId = params.getLatestActiveSessionId();
    const stillActive = latestActiveId === targetActiveId;
    if (/not found/i.test(msg)) {
      return {
        nextState: stillActive
          ? baseState
          : preserveActiveInPage(loaded, totalCount, latestActiveId, params.getLatestState()),
        fallbackActiveId: stillActive ? (loaded[0]?.id ?? null) : undefined,
        error: "",
      };
    }

    // Transient/500 failure: preserve whichever active session is currently selected and surface the error.
    return {
      nextState: preserveActiveInPage(loaded, totalCount, latestActiveId, params.getLatestState()),
      error: msg || "Could not verify active chat.",
    };
  }
}

export function fetchChatSessionsPage(
  limit = DEFAULT_SESSION_LIST_LIMIT,
  offset = 0,
): Promise<ChatSessionsPage> {
  const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  return apiFetch<ChatSessionsPage>(`/api/chat/sessions?${params}`);
}

export async function fetchChatSessions(): Promise<ChatSessionDTO[]> {
  const page = await fetchChatSessionsPage();
  return page.sessions;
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
    fetchAll<NoteOption>("/api/pages"),
    fetchAll<ProjectOption>("/api/projects"),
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
