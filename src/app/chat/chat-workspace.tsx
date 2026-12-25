"use client";

import {
  Check,
  MessageSquare,
  MessageSquarePlus,
  PanelLeft,
  PanelRightOpen,
  Pencil,
  Search,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  DEFAULT_SESSION_LIST_LIMIT,
  MAX_SESSION_TITLE,
  type ChatContext,
  type ChatSessionDTO,
} from "@/app/api/chat/_lib/types";
import { ChatSlideOver } from "@/components/chat/ChatSlideOver";
import {
  applySessionDelete,
  applySessionPage,
  applySessionUpdate,
  createRefreshCoordinator,
  deleteChatSession,
  fetchChatSessionDetail,
  fetchChatSessionsPage,
  refreshSessionList,
  renameChatSession,
  type SessionListState,
} from "@/components/chat/chat-client";
import { ChatThreadView } from "@/components/chat/chat-thread-view";
import { Modal } from "@/components/modal";
import { AiSettingsTab } from "@/components/settings/AiSettingsTab";
import { errorText } from "@/i18n/error-text";
import { useFormat } from "@/i18n/use-format";

type ChatWorkspaceProps = {
  initialSessions: ChatSessionDTO[];
  initialTotalCount: number;
  initialLoadedOffset: number;
  initialPinnedSessionId: string | null;
  initialSessionId: string | null;
  initialContext?: ChatContext;
};

export function ChatWorkspace({
  initialSessions,
  initialTotalCount,
  initialLoadedOffset,
  initialPinnedSessionId,
  initialSessionId,
  initialContext,
}: ChatWorkspaceProps) {
  const { t } = useTranslation(["chat", "common"]);
  const tRef = useRef(t);
  tRef.current = t;
  const fmt = useFormat();
  const searchId = useId();
  const [listState, setListState] = useState<SessionListState>({
    sessions: initialSessions,
    totalCount: initialTotalCount,
    loadedOffset: initialLoadedOffset,
    pinnedSessionId: initialPinnedSessionId,
  });
  const [refreshingSessions, setRefreshingSessions] = useState(false);
  const [loadingMoreSessions, setLoadingMoreSessions] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(initialSessionId);
  const [filterText, setFilterText] = useState("");
  const [mobileThreadsOpen, setMobileThreadsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [slideOverOpen, setSlideOverOpen] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [sidebarError, setSidebarError] = useState("");

  const wasSlideOverOpenRef = useRef(false);
  const listStateRef = useRef(listState);
  listStateRef.current = listState;
  const activeSessionIdRef = useRef(activeSessionId);
  activeSessionIdRef.current = activeSessionId;
  const listCoordinatorRef = useRef(createRefreshCoordinator());

  const { sessions, totalCount: totalSessionsCount, loadedOffset } = listState;

  const displayTitle = useCallback(
    (title: string) => (title === "New chat" ? t("newChat") : title),
    [t],
  );

  function formatThreadTime(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    const now = new Date();
    const sameDay =
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate();
    return sameDay
      ? fmt.date(date, { hour: "2-digit", minute: "2-digit" })
      : fmt.date(date, { month: "short", day: "numeric" });
  }

  // Keep local state in sync when router.refresh() delivers fresh server props.
  useEffect(() => {
    setListState({
      sessions: initialSessions,
      totalCount: initialTotalCount,
      loadedOffset: initialLoadedOffset,
      pinnedSessionId: initialPinnedSessionId,
    });
  }, [initialSessions, initialTotalCount, initialLoadedOffset, initialPinnedSessionId]);
  useEffect(() => {
    setActiveSessionId(initialSessionId);
  }, [initialSessionId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (activeSessionId) {
      url.searchParams.set("session", activeSessionId);
    } else {
      url.searchParams.delete("session");
    }
    window.history.replaceState(null, "", url.toString());
  }, [activeSessionId]);

  const runSessionRefresh = useCallback(async () => {
    const coordinator = listCoordinatorRef.current;
    const token = coordinator.startRefresh();
    setRefreshingSessions(true);
    setLoadingMoreSessions(false);

    try {
      const result = await refreshSessionList({
        getLatestState: () => listStateRef.current,
        getLatestActiveSessionId: () => activeSessionIdRef.current,
        loadPage: () => fetchChatSessionsPage(DEFAULT_SESSION_LIST_LIMIT, 0),
        loadSessionDetail: fetchChatSessionDetail,
      });
      if (!coordinator.finishRefresh(token)) return;

      setListState(result.nextState);
      if (result.fallbackActiveId !== undefined) {
        setActiveSessionId(result.fallbackActiveId);
      }
      setSidebarError(
        result.error ? errorText(tRef.current, result.error, tRef.current("sidebar.errors.verifyActive")) : "",
      );
    } catch (cause) {
      if (!coordinator.finishRefresh(token)) return;
      setSidebarError(errorText(tRef.current, cause, tRef.current("sidebar.errors.refreshSaved")));
    } finally {
      if (coordinator.isCurrent(token)) {
        setRefreshingSessions(false);
      }
    }
  }, []);

  const invalidateListRequests = useCallback(() => {
    const { shouldRerunRefresh } = listCoordinatorRef.current.invalidate();
    setLoadingMoreSessions(false);
    if (shouldRerunRefresh) {
      void runSessionRefresh();
    } else {
      setRefreshingSessions(false);
    }
  }, [runSessionRefresh]);

  useEffect(() => {
    const justClosed = wasSlideOverOpenRef.current && !slideOverOpen;
    wasSlideOverOpenRef.current = slideOverOpen;
    if (!justClosed) return;
    void runSessionRefresh();
  }, [slideOverOpen, runSessionRefresh]);

  const filteredSessions = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) => s.title.toLowerCase().includes(q) || displayTitle(s.title).toLowerCase().includes(q),
    );
  }, [sessions, filterText, displayTitle]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId],
  );

  const handleSessionChange = useCallback(
    (sessionId: string, title: string, created: boolean) => {
      const shiftedOrder = created || sessionId === listStateRef.current.pinnedSessionId;
      if (created) setActiveSessionId(sessionId);
      setListState((prev) => applySessionUpdate(prev, sessionId, title, created));
      if (shiftedOrder) invalidateListRequests();
    },
    [invalidateListRequests],
  );

  async function loadOlderSessions() {
    if (loadingMoreSessions || refreshingSessions) return;
    const coordinator = listCoordinatorRef.current;
    const token = coordinator.startLoadMore();
    const requestOffset = listStateRef.current.loadedOffset;
    setLoadingMoreSessions(true);
    setSidebarError("");
    try {
      const { sessions: nextPage, totalCount } = await fetchChatSessionsPage(
        DEFAULT_SESSION_LIST_LIMIT,
        requestOffset,
      );
      if (!coordinator.isCurrent(token)) return;
      setListState((prev) => applySessionPage(prev, nextPage, totalCount));
    } catch (cause) {
      if (!coordinator.isCurrent(token)) return;
      setSidebarError(errorText(t, cause, t("sidebar.errors.loadOlder")));
    } finally {
      if (coordinator.isCurrent(token)) {
        setLoadingMoreSessions(false);
      }
    }
  }

  function startNewChat() {
    setActiveSessionId(null);
    setMobileThreadsOpen(false);
  }

  function startRename(session: ChatSessionDTO) {
    setEditingId(session.id);
    setEditingTitle(displayTitle(session.title));
    setDeletingId(null);
    setSidebarError("");
  }

  async function submitRename(event: FormEvent) {
    event.preventDefault();
    if (!editingId) return;
    const trimmed = editingTitle.trim();
    if (!trimmed) {
      setEditingId(null);
      return;
    }
    try {
      const updated = await renameChatSession(editingId, trimmed);
      setListState((prev) => ({
        ...prev,
        sessions: prev.sessions.map((s) => (s.id === updated.id ? updated : s)),
      }));
      setEditingId(null);
      setSidebarError("");
    } catch (cause) {
      setSidebarError(errorText(t, cause, t("sidebar.errors.rename")));
    }
  }

  async function confirmDelete(id: string) {
    if (pendingDeleteId) return;
    setPendingDeleteId(id);
    try {
      await deleteChatSession(id);
      const fallbackNext = listStateRef.current.sessions.find((s) => s.id !== id)?.id ?? null;
      setListState((prev) => applySessionDelete(prev, id));
      setActiveSessionId((cur) => (cur === id ? fallbackNext : cur));
      setDeletingId(null);
      setSidebarError("");
      invalidateListRequests();
    } catch (cause) {
      setSidebarError(errorText(t, cause, t("sidebar.errors.delete")));
    } finally {
      setPendingDeleteId(null);
    }
  }

  const sidebarContent = (
    <div className="flex h-full flex-col bg-surface">
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line px-3">
        <button
          type="button"
          onClick={startNewChat}
          className="inline-flex h-9 flex-1 items-center justify-center gap-2 rounded-lg bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover"
        >
          <MessageSquarePlus className="size-4" aria-hidden="true" />
          <span>{t("newChat")}</span>
        </button>
        {mobileThreadsOpen && (
          <button
            type="button"
            aria-label={t("sidebar.closeThreadsAria")}
            onClick={() => setMobileThreadsOpen(false)}
            className="grid size-9 place-items-center rounded-lg text-muted hover:bg-indigo-500/10 hover:text-fg lg:hidden"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {sessions.length >= 4 && (
        <search className="shrink-0 border-b border-line p-2.5">
          <label htmlFor={searchId} className="sr-only">
            {t("sidebar.filterLabel")}
          </label>
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute start-2.5 size-3.5 text-muted" aria-hidden="true" />
            <input
              id={searchId}
              type="search"
              value={filterText}
              onChange={(event) => setFilterText(event.target.value)}
              placeholder={t("sidebar.filterPlaceholder")}
              dir="auto"
              className="h-8 w-full rounded-lg border border-line bg-bg ps-8 pe-2.5 text-xs text-fg placeholder:text-muted focus:border-accent"
            />
          </div>
        </search>
      )}

      {sidebarError && (
        <p role="alert" className="mx-2.5 mt-2 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-xs text-red-700 dark:text-red-400">
          {sidebarError}
        </p>
      )}

      <nav aria-label={t("sidebar.navAria")} className="flex-1 overflow-y-auto p-2">
        {filteredSessions.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-muted">
            {sessions.length === 0 ? t("sidebar.emptyNone") : t("sidebar.emptyFiltered")}
          </div>
        ) : (
          <ul className="space-y-1">
            {filteredSessions.map((session) => {
              const title = displayTitle(session.title);
              const selected = session.id === activeSessionId;
              const isEditing = editingId === session.id;
              const isDeleting = deletingId === session.id;

              if (isEditing) {
                return (
                  <li key={session.id}>
                    <form onSubmit={submitRename} className="flex items-center gap-1 rounded-lg border border-accent bg-bg p-1">
                      <label htmlFor={`rename-${session.id}`} className="sr-only">
                        {t("sidebar.renameLabel")}
                      </label>
                      <input
                        id={`rename-${session.id}`}
                        type="text"
                        autoFocus
                        maxLength={MAX_SESSION_TITLE}
                        dir="auto"
                        value={editingTitle}
                        onChange={(event) => setEditingTitle(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Escape") {
                            event.preventDefault();
                            setEditingId(null);
                          }
                        }}
                        className="h-7 min-w-0 flex-1 bg-transparent px-1.5 text-xs text-fg outline-none"
                      />
                      <button
                        type="submit"
                        aria-label={t("sidebar.saveTitleAria")}
                        className="grid size-7 place-items-center rounded text-emerald-500 hover:bg-emerald-500/15"
                      >
                        <Check className="size-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={t("sidebar.cancelRenameAria")}
                        onClick={() => setEditingId(null)}
                        className="grid size-7 place-items-center rounded text-muted hover:bg-indigo-500/10 hover:text-fg"
                      >
                        <X className="size-3.5" aria-hidden="true" />
                      </button>
                    </form>
                  </li>
                );
              }

              return (
                <li
                  key={session.id}
                  className={`group flex items-center gap-1 rounded-lg transition-colors ${
                    selected
                      ? "bg-indigo-500/15 text-accent-fg"
                      : "text-muted hover:bg-indigo-500/10 hover:text-fg"
                  }`}
                >
                  <button
                    type="button"
                    aria-current={selected ? "true" : undefined}
                    onClick={() => {
                      setActiveSessionId(session.id);
                      setMobileThreadsOpen(false);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-start text-xs"
                  >
                    <MessageSquare className="size-3.5 shrink-0 opacity-75" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium" dir="auto">
                        {title}
                      </span>
                      <span className="block text-[11px] opacity-70">{formatThreadTime(session.updatedAt)}</span>
                    </span>
                  </button>

                  {isDeleting ? (
                    <div className="flex shrink-0 items-center gap-0.5 pe-1">
                      <button
                        type="button"
                        disabled={pendingDeleteId !== null}
                        onClick={() => void confirmDelete(session.id)}
                        className="rounded bg-red-500 px-1.5 py-1 text-[11px] font-medium text-white hover:bg-red-600 disabled:opacity-60"
                      >
                        {pendingDeleteId === session.id ? "…" : t("common:actions.delete")}
                      </button>
                      <button
                        type="button"
                        disabled={pendingDeleteId !== null}
                        aria-label={t("sidebar.cancelDeleteAria")}
                        onClick={() => setDeletingId(null)}
                        className="grid size-6 place-items-center rounded text-muted hover:text-fg disabled:opacity-60"
                      >
                        <X className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex shrink-0 items-center gap-0.5 pe-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
                      <button
                        type="button"
                        aria-label={t("sidebar.renameAria", { title })}
                        title={t("sidebar.renameTitle")}
                        onClick={() => startRename(session)}
                        className="grid size-7 place-items-center rounded text-muted hover:bg-bg/70 hover:text-fg"
                      >
                        <Pencil className="size-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        disabled={pendingDeleteId !== null}
                        aria-label={t("sidebar.deleteAria", { title })}
                        title={t("common:actions.delete")}
                        onClick={() => {
                          setDeletingId(session.id);
                          setEditingId(null);
                        }}
                        className="grid size-7 place-items-center rounded text-muted hover:bg-red-500/15 hover:text-red-500 disabled:opacity-60"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {loadedOffset < totalSessionsCount && (
          <div className="pt-2">
            <button
              type="button"
              disabled={loadingMoreSessions || refreshingSessions}
              onClick={() => void loadOlderSessions()}
              className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-xs font-medium text-muted hover:border-accent hover:text-fg disabled:opacity-60"
            >
              {loadingMoreSessions
                ? t("sidebar.loadingOlder")
                : refreshingSessions
                  ? t("sidebar.refreshing")
                  : t("sidebar.loadOlderMore", { count: totalSessionsCount - loadedOffset })}
            </button>
          </div>
        )}
      </nav>
    </div>
  );

  return (
    <div className="mx-auto flex h-[calc(100dvh-5.5rem)] min-h-[28rem] max-w-6xl overflow-hidden rounded-xl border border-line bg-bg shadow-xs sm:h-[calc(100dvh-7.5rem)]">
      <aside aria-label={t("sidebar.historyAria")} className="hidden w-64 shrink-0 border-e border-line lg:block">
        {sidebarContent}
      </aside>

      {mobileThreadsOpen && (
        <Modal
          label={t("sidebar.threadsModalLabel")}
          onClose={() => setMobileThreadsOpen(false)}
          className="drawer me-auto h-dvh max-h-none w-72 max-w-[85vw] border-e border-line bg-surface"
        >
          {sidebarContent}
        </Modal>
      )}

      <section className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-3 sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              aria-label={t("sidebar.openThreadsAria")}
              onClick={() => setMobileThreadsOpen(true)}
              className="grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-indigo-500/10 hover:text-fg lg:hidden"
            >
              <PanelLeft className="size-5 rtl:-scale-x-100" aria-hidden="true" />
            </button>
            <h1 className="truncate text-sm font-semibold text-fg" dir="auto">
              {activeSession ? displayTitle(activeSession.title) : t("newConversation")}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSlideOverOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 text-xs font-medium text-muted hover:border-accent hover:text-fg"
              title={t("sidebar.slideOverTitle")}
            >
              <PanelRightOpen className="size-4" aria-hidden="true" />
              <span className="hidden sm:inline">{t("sidebar.slideOver")}</span>
              <kbd className="hidden font-sans text-[11px] opacity-75 md:inline">Ctrl J</kbd>
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 text-xs font-medium text-muted hover:border-accent hover:text-fg"
            >
              <Settings className="size-4" aria-hidden="true" />
              <span className="hidden sm:inline">{t("sidebar.aiSettings")}</span>
            </button>
          </div>
        </header>

        <ChatThreadView
          sessionId={activeSessionId}
          onSessionChange={handleSessionChange}
          externalContext={initialContext}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      </section>

      {settingsOpen && (
        <Modal
          label={t("sidebar.aiSettingsModalLabel")}
          onClose={() => setSettingsOpen(false)}
          className="mx-auto mt-[6vh] max-h-[88dvh] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-xl border border-line bg-surface p-5 shadow-2xl"
        >
          <div className="mb-3 flex items-center justify-end">
            <button
              type="button"
              aria-label={t("sidebar.closeAiSettingsAria")}
              onClick={() => setSettingsOpen(false)}
              className="grid size-8 place-items-center rounded-lg text-muted hover:bg-indigo-500/10 hover:text-fg"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
          <AiSettingsTab />
        </Modal>
      )}

      <ChatSlideOver
        open={slideOverOpen}
        onOpenChange={setSlideOverOpen}
        context={initialContext}
        initialSessionId={activeSessionId}
      />
    </div>
  );
}
