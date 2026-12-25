import { iterateSseFrames } from "@/app/api/chat/_lib/sse";
import {
  DEFAULT_SESSION_LIST_LIMIT,
  isRunningStatus,
  type ChatContext,
  type ChatMessageDTO,
  type ChatSessionDTO,
  type ChatStreamEvent,
  type PublicAiSettings,
  type StoredToolCall,
} from "@/app/api/chat/_lib/types";
import { ApiError, apiFetch, fetchAll } from "@/lib/client-api";
import { markRouterCacheStale } from "@/lib/router-cache";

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

export function deleteChatSession(id: string): Promise<void> {
  return apiFetch<void>(`/api/chat/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** Asks the server to stop the running reply. It ends shortly after, keeping what it wrote so far. */
export function stopChatReply(sessionId: string): Promise<void> {
  return apiFetch<void>(`/api/chat/sessions/${encodeURIComponent(sessionId)}/stop`, { method: "POST", body: {} });
}

const FOLLOW_INTERVAL_MS = 1000;
const MAX_FOLLOW_FAILURES = 5;

/** Tools that change text the user may have open. The editors must show it before the next autosave. */
const TEXT_TOOLS = new Set(["update_note", "upsert_journal"]);

export function changedOpenText(call: StoredToolCall): boolean {
  return call.ok && TEXT_TOOLS.has(call.name);
}

/** Repeats a request through short network problems. Returns null when aborted. */
async function fetchPatiently<T>(request: () => Promise<T>, signal: AbortSignal): Promise<T | null> {
  for (let failures = 0; !signal.aborted; ) {
    try {
      const result = await request();
      return signal.aborted ? null : result;
    } catch (cause) {
      if (signal.aborted) return null;
      failures++;
      const isGone = cause instanceof ApiError && cause.status === 404;
      if (isGone || failures >= MAX_FOLLOW_FAILURES) throw cause;
      await waitForNextPoll();
    }
  }
  return null;
}

const waitForNextPoll = () => new Promise((resolve) => setTimeout(resolve, FOLLOW_INTERVAL_MS));

/**
 * Loads a chat, and follows its reply while one is running on the server.
 * Resolves with the last messages, or null when it was aborted.
 */
export async function followChatSession(params: {
  sessionId: string;
  signal: AbortSignal;
  /** A reply is known to be running, so a failed first load is tried again instead of reported at once. */
  replyStarted?: boolean;
  onMessages?: (messages: ChatMessageDTO[], running: boolean) => void;
  /** The followed reply changed workspace data that is not on screen yet. */
  onWorkspaceChange?: () => void;
}): Promise<ChatMessageDTO[] | null> {
  const { sessionId, signal } = params;
  let followed = params.replyStarted ?? false;
  let textChanges = 0;
  const show = (messages: ChatMessageDTO[]) => {
    const last = messages.at(-1);
    const running = last !== undefined && isRunningStatus(last.status);
    params.onMessages?.(messages, running);
    followed ||= running;
    if (!followed) return;
    const calls = last?.toolCalls ?? [];
    const newTextChanges = calls.filter(changedOpenText).length;
    const endedWithChanges = !running && calls.some((call) => call.ok && call.kind === "write");
    if (newTextChanges > textChanges || endedWithChanges) params.onWorkspaceChange?.();
    textChanges = newTextChanges;
  };
  const load = () => fetchChatSessionDetail(sessionId);
  const loadLatest = () => apiFetch<ChatMessageDTO>(`/api/chat/sessions/${encodeURIComponent(sessionId)}/reply`);

  let detail = params.replyStarted ? await fetchPatiently(load, signal) : await load();
  while (detail && !signal.aborted) {
    let { messages } = detail;
    let last = messages.at(-1);
    show(messages);

    // Only the running reply changes, so only that message is loaded again.
    while (last && isRunningStatus(last.status)) {
      await waitForNextPoll();
      const latest: ChatMessageDTO | null = await fetchPatiently(loadLatest, signal);
      if (!latest) return null;
      if (latest.id !== last.id) break;
      last = latest;
      messages = [...messages.slice(0, -1), latest];
      show(messages);
    }
    if (!last || !isRunningStatus(last.status)) return messages;
    // The reply was removed because it stopped while empty, or a newer message follows it.
    detail = await fetchPatiently(load, signal);
  }
  return null;
}

const watchedSessions = new Set<string>();

/** Follows a reply whose chat is no longer on screen, so open pages still show what it changes. */
export async function watchReplyInBackground(
  sessionId: string,
  /** False when the chat was left before it was known whether a reply is running. */
  replyStarted = true,
): Promise<void> {
  if (watchedSessions.has(sessionId)) return;
  watchedSessions.add(sessionId);
  const refreshPages = () => markRouterCacheStale(null, { forceImmediate: true });
  try {
    await followChatSession({
      sessionId,
      signal: new AbortController().signal,
      replyStarted,
      onWorkspaceChange: refreshPages,
    });
  } catch {
    // The connection or the chat is gone, so what the reply changed is unknown. Its chat shows how it ended.
    refreshPages();
  } finally {
    watchedSessions.delete(sessionId);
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
    throw new ApiError(failure?.error ?? `Chat request failed (${response.status})`, response.status);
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
