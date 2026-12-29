"use client";

import {
  AlertCircle,
  ArrowUp,
  Bot,
  FileText,
  FolderKanban,
  Loader2,
  Paperclip,
  Settings,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { ThinkingMark } from "@/components/logo";
import { useTranslation } from "react-i18next";
import {
  AI_PROVIDER_DEFAULTS,
  isRunningStatus,
  type ChatContext,
  type ChatMessageDTO,
  type PublicAiSettings,
  type StoredToolCall,
} from "@/app/api/chat/_lib/types";
import { AI_SETTINGS_CHANGED_EVENT } from "@/components/settings/AiSettingsTab";
import { errorText } from "@/i18n/error-text";
import { APP_NAME } from "@/lib/brand";
import { ApiError } from "@/lib/client-api";
import { consumeRouterCacheStale, markRouterCacheStale } from "@/lib/router-cache";
import {
  changedOpenText,
  fetchAiSettings,
  fetchWorkspaceContextOptions,
  followChatSession,
  stopChatReply,
  streamChatMessage,
  watchReplyInBackground,
  type NoteOption,
  type ProjectOption,
} from "./chat-client";
import { MarkdownContent } from "./markdown-content";
import { PendingToolBadge, ToolCallBadge, type PendingToolCall } from "./tool-call-badge";
import "./chat.css";

const AUTO_SCROLL_THRESHOLD_PX = 80;

const DEFAULT_PROMPT_KEYS = [
  "prompts.default.attention",
  "prompts.default.projects",
  "prompts.default.createTask",
] as const;

const NOTE_CONTEXT_PROMPT_KEYS = [
  "prompts.note.summarize",
  "prompts.note.toTasks",
  "prompts.note.improve",
] as const;

const PROJECT_CONTEXT_PROMPT_KEYS = [
  "prompts.project.tasksLeft",
  "prompts.project.nextSteps",
] as const;

const PROJECT_STATUS_KEYS = new Set(["active", "on_hold", "completed", "archived"]);

export type ChatThreadViewProps = {
  sessionId: string | null;
  onSessionChange?: (sessionId: string, title: string, created: boolean) => void;
  /** The chat was deleted. */
  onSessionMissing?: () => void;
  /** Externally supplied workspace context (e.g., from current note or project page). */
  externalContext?: ChatContext;
  /** Compact density for slide-over panel. */
  compact?: boolean;
  /** Callback to open AI provider settings. */
  onOpenSettings?: () => void;
  /** Focus the message composer when mounted or toggled open. */
  autoFocusInput?: boolean;
};

type NoticeKind = "stopped" | "interrupted" | "failed" | "deleted" | "lostReply";

type UiMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  toolCalls: StoredToolCall[];
  pendingTools?: PendingToolCall[];
  streaming?: boolean;
  /** Why the reply ended early. */
  noticeKind?: NoticeKind;
  noticeText?: string;
};

function toUiMessages(rows: ChatMessageDTO[]): UiMessage[] {
  return rows
    .filter((row): row is ChatMessageDTO & { role: "user" | "assistant" } => row.role === "user" || row.role === "assistant")
    .map((row) => ({
      id: row.id,
      role: row.role,
      content: row.content,
      toolCalls: row.toolCalls ?? [],
      streaming: isRunningStatus(row.status),
      noticeKind:
        row.status === "stopped"
          ? "stopped"
          : row.status === "interrupted"
            ? "interrupted"
            : row.status === "failed"
              ? "failed"
              : undefined,
      noticeText: row.status === "failed" ? (row.error ?? undefined) : undefined,
    }));
}

export function ChatThreadView({
  sessionId,
  onSessionChange,
  onSessionMissing,
  externalContext,
  compact = false,
  onOpenSettings,
  autoFocusInput = false,
}: ChatThreadViewProps) {
  const router = useRouter();
  const pathname = usePathname();
  const inputId = useId();
  const contextPickerId = useId();

  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [stopping, setStopping] = useState(false);
  const { t } = useTranslation(["chat", "common", "projects"]);
  const tRef = useRef(t);
  tRef.current = t;
  const [input, setInput] = useState("");
  const [error, setError] = useState("");

  const [aiSettings, setAiSettings] = useState<PublicAiSettings | null>(null);
  const [settingsLoadError, setSettingsLoadError] = useState("");
  const [notes, setNotes] = useState<NoteOption[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [contextLoadError, setContextLoadError] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [manualContext, setManualContext] = useState<ChatContext>({});

  const formRef = useRef<HTMLFormElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  /** Chat of the running reply. Null until the server has created a new chat. */
  const replySessionRef = useRef<string | null>(null);
  const stopWhenStartedRef = useRef(false);
  const skipNextFetchForSessionRef = useRef<string | null>(null);
  const stickToBottomRef = useRef(true);

  const effectiveContext: ChatContext = useMemo(
    () => ({
      noteId: manualContext.noteId !== undefined ? manualContext.noteId : externalContext?.noteId ?? null,
      projectId: manualContext.projectId !== undefined ? manualContext.projectId : externalContext?.projectId ?? null,
      noteTitle: manualContext.noteTitle ?? externalContext?.noteTitle ?? null,
      projectTitle: manualContext.projectTitle ?? externalContext?.projectTitle ?? null,
      pathname,
    }),
    [manualContext, externalContext, pathname],
  );

  useEffect(() => {
    if (externalContext?.noteId || externalContext?.projectId) {
      setManualContext({});
    }
  }, [externalContext?.noteId, externalContext?.projectId]);

  const reloadWorkspaceContextOptions = useCallback(async () => {
    try {
      const data = await fetchWorkspaceContextOptions();
      setNotes(data.notes);
      setProjects(data.projects);
      setContextLoadError("");
    } catch (cause) {
      setContextLoadError(errorText(tRef.current, cause, tRef.current("thread.errors.loadContext")));
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetchAiSettings()
      .then((data) => {
        if (!active) return;
        setAiSettings(data);
        setSettingsLoadError("");
      })
      .catch((cause) => {
        if (!active) return;
        setSettingsLoadError(errorText(tRef.current, cause, tRef.current("thread.errors.loadSettings")));
      });

    void reloadWorkspaceContextOptions();

    const onSettingsChanged = (event: Event) => {
      const detail = (event as CustomEvent<PublicAiSettings>).detail;
      if (detail) {
        setAiSettings(detail);
        setSettingsLoadError("");
      }
    };
    window.addEventListener(AI_SETTINGS_CHANGED_EVENT, onSettingsChanged);
    return () => {
      active = false;
      window.removeEventListener(AI_SETTINGS_CHANGED_EVENT, onSettingsChanged);
    };
  }, [reloadWorkspaceContextOptions]);

  const refreshWorkspace = useCallback(() => {
    consumeRouterCacheStale();
    router.refresh();
    void reloadWorkspaceContextOptions();
  }, [reloadWorkspaceContextOptions, router]);

  /** Shows a saved chat, and follows its reply when one is still running on the server. */
  const followSession = useCallback(
    async (id: string, signal: AbortSignal, replyStarted = false) => {
      let wasRunning = replyStarted;
      let loaded = false;
      const keepWatching = () => {
        if (wasRunning || !loaded) void watchReplyInBackground(id, wasRunning);
      };
      signal.addEventListener("abort", keepWatching);
      await followChatSession({
        sessionId: id,
        signal,
        replyStarted,
        onMessages: (rows, running) => {
          loaded = true;
          wasRunning ||= running;
          replySessionRef.current = id;
          setMessages(toUiMessages(rows));
          setStreaming(running);
          setLoadingThread(false);
        },
        onWorkspaceChange: refreshWorkspace,
      })
        .catch((cause) => {
          if (!wasRunning || signal.aborted) throw cause;
          const isDeleted = cause instanceof ApiError && cause.status === 404;
          const noticeKind: NoticeKind = isDeleted ? "deleted" : "lostReply";
          const notice = tRef.current(isDeleted ? "thread.deletedNotice" : "thread.lostReplyNotice");
          setMessages((prev) =>
            prev.map((m) =>
              m.streaming ? { ...m, streaming: false, pendingTools: [], noticeKind } : m,
            ),
          );
          throw isDeleted ? new ApiError(notice, cause.status) : new ApiError(notice, 0);
        })
        .finally(() => signal.removeEventListener("abort", keepWatching));
    },
    [refreshWorkspace],
  );
  // Read through a ref, so a new router or callback identity does not reload the chat.
  const followSessionRef = useRef(followSession);
  useEffect(() => {
    followSessionRef.current = followSession;
  }, [followSession]);
  const onSessionMissingRef = useRef(onSessionMissing);
  useEffect(() => {
    onSessionMissingRef.current = onSessionMissing;
  }, [onSessionMissing]);

  // Load the chat whenever sessionId changes. Leaving a chat only disconnects: its reply goes on.
  useEffect(() => {
    if (sessionId && skipNextFetchForSessionRef.current === sessionId) {
      skipNextFetchForSessionRef.current = null;
      return;
    }

    abortRef.current?.abort();
    abortRef.current = null;
    replySessionRef.current = null;
    setStreaming(false);
    setStopping(false);
    setError("");

    if (!sessionId) {
      setMessages([]);
      setLoadingThread(false);
      return;
    }

    const controller = new AbortController();
    setLoadingThread(true);
    stickToBottomRef.current = true;
    followSessionRef.current(sessionId, controller.signal).catch((cause) => {
      if (controller.signal.aborted) return;
      setStreaming(false);
      setLoadingThread(false);
      setError(errorText(tRef.current, cause, tRef.current("thread.errors.loadConversation")));
      if (cause instanceof ApiError && cause.status === 404) onSessionMissingRef.current?.();
    });

    return () => controller.abort();
  }, [sessionId]);

  useEffect(() => {
    if (autoFocusInput) {
      textareaRef.current?.focus();
    }
  }, [autoFocusInput]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (stickToBottomRef.current) {
      bottomRef.current?.scrollIntoView({ behavior: "auto", block: "end" });
    }
  }, [messages]);

  function handleScroll() {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottomRef.current = distanceFromBottom < AUTO_SCROLL_THRESHOLD_PX;
  }

  const activeNoteLabel = useMemo(() => {
    if (!effectiveContext.noteId) return null;
    return (
      effectiveContext.noteTitle ||
      notes.find((n) => n.id === effectiveContext.noteId)?.title ||
      t("thread.selectedNoteFallback")
    );
  }, [effectiveContext.noteId, effectiveContext.noteTitle, notes, t]);

  const activeProjectLabel = useMemo(() => {
    if (!effectiveContext.projectId) return null;
    return (
      effectiveContext.projectTitle ||
      projects.find((p) => p.id === effectiveContext.projectId)?.title ||
      t("thread.selectedProjectFallback")
    );
  }, [effectiveContext.projectId, effectiveContext.projectTitle, projects, t]);

  const providerNeedsKey =
    aiSettings !== null &&
    !AI_PROVIDER_DEFAULTS[aiSettings.provider].apiKeyOptional &&
    !aiSettings.hasApiKey &&
    !aiSettings.envKeyAvailable;

  const requestStop = useCallback(async (id: string) => {
    try {
      await stopChatReply(id);
    } catch (cause) {
      setStopping(false);
      setError(errorText(tRef.current, cause, tRef.current("thread.errors.stopReply")));
    }
  }, []);

  /** The reply runs on the server, so it is over only when the server says so. */
  const stopStreaming = useCallback(() => {
    setStopping(true);
    if (replySessionRef.current) void requestStop(replySessionRef.current);
    else stopWhenStartedRef.current = true;
  }, [requestStop]);

  const failAssistantMessage = useCallback((assistantMsgId: string, message: string) => {
    setError(message);
    setMessages((prev) =>
      prev
        .map((m) => (m.id === assistantMsgId ? { ...m, streaming: false, pendingTools: [] } : m))
        .filter((m) => !(m.id === assistantMsgId && !m.content && m.toolCalls.length === 0)),
    );
  }, []);

  const sendMessage = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || streaming || loadingThread) return;

      setError("");
      setInput("");
      setPickerOpen(false);
      stickToBottomRef.current = true;

      const userMsgId = `local-user-${crypto.randomUUID()}`;
      const assistantMsgId = `local-assistant-${crypto.randomUUID()}`;

      setMessages((prev) => [
        ...prev,
        { id: userMsgId, role: "user", content: text, toolCalls: [] },
        { id: assistantMsgId, role: "assistant", content: "", toolCalls: [], pendingTools: [], streaming: true },
      ]);

      const controller = new AbortController();
      abortRef.current = controller;
      replySessionRef.current = null;
      stopWhenStartedRef.current = false;
      let ended = false;
      let startedSessionId: string | null = null;
      // Leaving before the server names the chat keeps the connection until it does.
      const connection = new AbortController();
      const continueInBackground = () => {
        if (!startedSessionId || ended) return;
        connection.abort();
        void watchReplyInBackground(startedSessionId);
      };
      controller.signal.addEventListener("abort", continueInBackground);
      setStreaming(true);
      setStopping(false);

      try {
        await streamChatMessage({
          sessionId,
          message: text,
          context: effectiveContext,
          signal: connection.signal,
          onEvent: (event) => {
            if (event.type === "session") {
              startedSessionId = event.sessionId;
              // Pages cached before this reply do not show its chat or its changes.
              markRouterCacheStale(pathname);
              if (controller.signal.aborted) continueInBackground();
            }
            if (controller.signal.aborted) return;

            if (event.type === "session") {
              replySessionRef.current = event.sessionId;
              if (stopWhenStartedRef.current) void requestStop(event.sessionId);
              if (event.sessionId !== sessionId) {
                skipNextFetchForSessionRef.current = event.sessionId;
              }
              onSessionChange?.(event.sessionId, event.title, event.created);
            } else if (event.type === "text") {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId ? { ...m, content: m.content + event.delta } : m,
                ),
              );
            } else if (event.type === "tool_start") {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        pendingTools: [
                          ...(m.pendingTools ?? []),
                          {
                            id: event.id,
                            name: event.name,
                            args: event.args,
                            label: event.label,
                            kind: event.kind,
                          },
                        ],
                      }
                    : m,
                ),
              );
            } else if (event.type === "tool_result") {
              if (changedOpenText(event.toolCall)) refreshWorkspace();
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        pendingTools: (m.pendingTools ?? []).filter((p) => p.id !== event.toolCall.id),
                        toolCalls: [...m.toolCalls, event.toolCall],
                      }
                    : m,
                ),
              );
            } else if (event.type === "done") {
              ended = true;
              setMessages((prev) =>
                prev
                  .map((m) =>
                    m.id === assistantMsgId
                      ? {
                          ...m,
                          id: event.messageId ?? m.id,
                          streaming: false,
                          pendingTools: [],
                          noticeKind: event.stopped ? ("stopped" as const) : undefined,
                        }
                      : m,
                  )
                  .filter((m) => !(m.id === assistantMsgId && !m.content && m.toolCalls.length === 0)),
              );
              onSessionChange?.(event.sessionId, event.title, false);
              if (event.mutated) refreshWorkspace();
            } else if (event.type === "error") {
              ended = true;
              failAssistantMessage(assistantMsgId, event.message);
              if (event.mutated) refreshWorkspace();
            }
          },
        }).catch((cause) => {
          // Once the reply has started, a lost connection does not end it.
          if (!startedSessionId) throw cause;
        });
        // followSession takes over watching when the chat is left from here on.
        controller.signal.removeEventListener("abort", continueInBackground);
        if (!ended && !controller.signal.aborted && startedSessionId) {
          await followSession(startedSessionId, controller.signal, true);
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          const message = errorText(tRef.current, cause, tRef.current("thread.errors.sendMessage"));
          failAssistantMessage(assistantMsgId, message);
          if (cause instanceof ApiError && cause.status === 404 && onSessionMissingRef.current) {
            // The message was not sent, so it is given back for the new chat.
            if (!startedSessionId) setInput(text);
            onSessionMissingRef.current();
          }
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setStreaming(false);
          setMessages((prev) =>
            prev
              .map((m) =>
                m.id === assistantMsgId ? { ...m, streaming: false, pendingTools: [] } : m,
              )
              .filter((m) => !(m.id === assistantMsgId && !m.content && m.toolCalls.length === 0)),
          );
          // Return keyboard focus to the composer, unless the user is working elsewhere on the page.
          const focused = document.activeElement;
          if (!focused || focused === document.body || formRef.current?.contains(focused)) {
            textareaRef.current?.focus();
          }
        }
      }
    },
    [
      effectiveContext,
      failAssistantMessage,
      followSession,
      loadingThread,
      onSessionChange,
      pathname,
      refreshWorkspace,
      requestStop,
      sessionId,
      streaming,
    ],
  );

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendMessage(input);
  }

  /** IME-safe Enter-to-submit (guards isComposing and Safari's keyCode === 229). */
  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (event.nativeEvent.isComposing || event.keyCode === 229) {
        return;
      }
      if (!streaming && !loadingThread && input.trim()) {
        formRef.current?.requestSubmit();
      }
    }
  }

  const starterPrompts = (
    activeNoteLabel
      ? NOTE_CONTEXT_PROMPT_KEYS
      : activeProjectLabel
        ? PROJECT_CONTEXT_PROMPT_KEYS
        : DEFAULT_PROMPT_KEYS
  ).map((key) => t(key));

  function renderNotice(msg: UiMessage): string | undefined {
    if (msg.noticeText) return msg.noticeText;
    switch (msg.noticeKind) {
      case "stopped":
        return t("thread.stoppedNotice");
      case "interrupted":
        return t("thread.interruptedNotice");
      case "failed":
        return t("thread.failedNotice");
      case "deleted":
        return t("thread.deletedNotice");
      case "lostReply":
        return t("thread.lostReplyNotice");
      default:
        return undefined;
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {(providerNeedsKey || settingsLoadError) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-200">
          <span className="flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
            <span>
              {settingsLoadError
                ? settingsLoadError
                : t("thread.providerNeedsKey", {
                    provider: AI_PROVIDER_DEFAULTS[aiSettings!.provider].shortLabel,
                  })}
            </span>
          </span>
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 px-2.5 py-1 font-medium hover:bg-amber-500/15"
            >
              <Settings className="size-3.5" aria-hidden="true" />
              {t("thread.configureAi")}
            </button>
          )}
        </div>
      )}

      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        role="log"
        aria-live="polite"
        aria-label={t("thread.messagesAria")}
        className={`flex-1 overflow-y-auto ${compact ? "px-3 py-4" : "px-4 py-6 sm:px-6"}`}
      >
        {loadingThread ? (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-muted">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            <span>{t("thread.loadingConversation")}</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center gap-4 py-8 text-center">
            <div className="shrink-0 grid size-12 place-items-center rounded-2xl bg-accent/15 text-accent-fg">
              <Sparkles className="size-6" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-fg">{t("thread.assistantTitle", { app: APP_NAME })}</h2>
              <p className="text-sm text-muted">
                <bdi>{t("thread.assistantDescription")}</bdi>
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2 pt-1">
              {starterPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={streaming}
                  onClick={() => void sendMessage(prompt)}
                  dir="auto"
                  className="rounded-xl border border-line bg-surface px-3 py-2 text-xs font-medium text-fg transition-colors hover:border-accent hover:bg-accent/10"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className={`mx-auto space-y-4 ${compact ? "max-w-full" : "max-w-3xl"}`}>
            {messages.map((msg) => {
              if (msg.role === "user") {
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div
                      dir="auto"
                      className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-ee-sm bg-accent px-4 py-2.5 text-sm leading-relaxed text-on-accent shadow-xs"
                    >
                      {msg.content}
                    </div>
                  </div>
                );
              }

              const notice = renderNotice(msg);

              return (
                <div key={msg.id} className="flex items-start gap-2.5">
                  <div
                    aria-hidden="true"
                    className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg border border-line bg-surface text-accent-fg"
                  >
                    <Bot className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-2">
                    {(msg.toolCalls.length > 0 || (msg.pendingTools && msg.pendingTools.length > 0)) && (
                      <div className="flex flex-wrap gap-1.5" aria-label={t("thread.workspaceActionsAria")}>
                        {msg.toolCalls.map((tc) => (
                          <ToolCallBadge key={tc.id} toolCall={tc} />
                        ))}
                        {(msg.pendingTools ?? []).map((pending) => (
                          <PendingToolBadge key={pending.id} tool={pending} />
                        ))}
                      </div>
                    )}

                    {(msg.content || msg.streaming) && (
                      <div
                        dir="auto"
                        className="rounded-2xl rounded-ss-sm border border-line bg-surface px-4 py-3 text-fg shadow-xs"
                      >
                        {msg.content ? (
                          <MarkdownContent content={msg.content} />
                        ) : (
                          <span className="inline-flex items-center gap-2 text-xs text-muted">
                            <ThinkingMark className="h-5 text-accent" />
                            <span>{t("thread.thinking")}</span>
                          </span>
                        )}
                        {msg.streaming && msg.content && (
                          <span
                            aria-hidden="true"
                            className="ms-1 inline-block h-3.5 w-1.5 animate-pulse rounded-xs bg-accent align-middle"
                          />
                        )}
                      </div>
                    )}

                    {notice && (
                      <p dir="auto" className="text-xs text-muted">
                        {notice}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className={`mx-auto mb-2 flex w-full items-center justify-between gap-2 px-3 ${compact ? "" : "max-w-3xl sm:px-6"}`}
        >
          <div className="flex flex-1 items-center justify-between gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-400">
            <span className="flex items-center gap-2">
              <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
              <span dir="auto">{error}</span>
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              {onOpenSettings && /api key|connect|ollama|provider|401|403/i.test(error) && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="rounded border border-red-500/40 px-2 py-0.5 font-medium hover:bg-red-500/15"
                >
                  {t("sidebar.aiSettings")}
                </button>
              )}
              <button
                type="button"
                aria-label={t("thread.dismissErrorAria")}
                onClick={() => setError("")}
                className="rounded p-0.5 hover:bg-red-500/15"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}

      <div className={`shrink-0 border-t border-line bg-surface ${compact ? "p-3" : "px-4 py-3 sm:px-6"}`}>
        <div className={`mx-auto space-y-2 ${compact ? "max-w-full" : "max-w-3xl"}`}>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              aria-expanded={pickerOpen}
              aria-controls={contextPickerId}
              onClick={() => setPickerOpen((open) => !open)}
              className="inline-flex min-h-7 items-center gap-1.5 rounded-lg border border-line bg-bg px-2 py-1 text-xs text-muted hover:border-accent hover:text-fg"
            >
              <Paperclip className="size-3.5" aria-hidden="true" />
              <span>{t("thread.attachContext")}</span>
            </button>

            {activeNoteLabel && (
              <span className="inline-flex max-w-56 items-center gap-1.5 rounded-lg border border-accent/35 bg-accent/10 px-2 py-1 text-xs text-accent-fg">
                <FileText className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate" dir="auto">
                  {activeNoteLabel}
                </span>
                <button
                  type="button"
                  aria-label={t("thread.removeNoteContextAria")}
                  onClick={() => setManualContext((c) => ({ ...c, noteId: null, noteTitle: null }))}
                  className="rounded p-0.5 hover:bg-accent/20"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              </span>
            )}

            {activeProjectLabel && (
              <span className="inline-flex max-w-56 items-center gap-1.5 rounded-lg border border-accent/35 bg-accent/10 px-2 py-1 text-xs text-accent-fg">
                <FolderKanban className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate" dir="auto">
                  {activeProjectLabel}
                </span>
                <button
                  type="button"
                  aria-label={t("thread.removeProjectContextAria")}
                  onClick={() => setManualContext((c) => ({ ...c, projectId: null, projectTitle: null }))}
                  className="rounded p-0.5 hover:bg-accent/20"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              </span>
            )}

            {aiSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                disabled={!onOpenSettings}
                className="ms-auto hidden items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-muted hover:bg-accent/10 hover:text-fg disabled:cursor-default sm:inline-flex"
              >
                <span>{AI_PROVIDER_DEFAULTS[aiSettings.provider].shortLabel}</span>
                <span aria-hidden="true">·</span>
                <span className="max-w-36 truncate font-mono text-[11px]">{aiSettings.model}</span>
              </button>
            )}
          </div>

          {pickerOpen && (
            <div
              id={contextPickerId}
              className="space-y-2 rounded-xl border border-line bg-bg p-2.5"
            >
              {contextLoadError && (
                <p role="alert" className="text-xs text-red-700 dark:text-red-400">
                  {contextLoadError}
                </p>
              )}
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-muted">{t("thread.activeNoteLabel")}</span>
                  <select
                    value={effectiveContext.noteId ?? ""}
                    onChange={(event) => {
                      const id = event.target.value || null;
                      const match = notes.find((n) => n.id === id);
                      setManualContext((c) => ({ ...c, noteId: id, noteTitle: match?.title ?? null }));
                    }}
                    className="h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-xs text-fg"
                  >
                    <option value="">{t("common:labels.none")}</option>
                    {notes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.icon ? `${n.icon} ` : ""}
                        {n.title}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs">
                  <span className="font-medium text-muted">{t("thread.activeProjectLabel")}</span>
                  <select
                    value={effectiveContext.projectId ?? ""}
                    onChange={(event) => {
                      const id = event.target.value || null;
                      const match = projects.find((p) => p.id === id);
                      setManualContext((c) => ({ ...c, projectId: id, projectTitle: match?.title ?? null }));
                    }}
                    className="h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-xs text-fg"
                  >
                    <option value="">{t("common:labels.none")}</option>
                    {projects.map((p) => {
                      const statusLabel = PROJECT_STATUS_KEYS.has(p.status)
                        ? t(`projects:statuses.${p.status as "active" | "on_hold" | "completed" | "archived"}`)
                        : p.status;
                      return (
                        <option key={p.id} value={p.id}>
                          {p.title} ({statusLabel})
                        </option>
                      );
                    })}
                  </select>
                </label>
              </div>
            </div>
          )}

          <form
            ref={formRef}
            onSubmit={handleFormSubmit}
            className="flex items-end gap-2 rounded-xl border border-line bg-bg p-2 focus-within:border-accent"
          >
            <label htmlFor={inputId} className="sr-only">
              {t("thread.composerLabel", { app: APP_NAME })}
            </label>
            <textarea
              ref={textareaRef}
              id={inputId}
              name="message"
              rows={1}
              dir="auto"
              enterKeyHint="send"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={handleComposerKeyDown}
              placeholder={t("thread.composerPlaceholder")}
              className="chat-composer-textarea resize-none bg-transparent px-2 py-2 text-base sm:text-sm text-fg outline-none placeholder:text-muted"
            />
            {streaming ? (
              <button
                type="button"
                onClick={stopStreaming}
                disabled={stopping}
                aria-label={stopping ? t("thread.stoppingAria") : t("thread.stopAria")}
                className="disabled:opacity-40 grid size-10 shrink-0 place-items-center rounded-lg bg-red-500/15 text-red-700 hover:bg-red-500/25 dark:text-red-400"
              >
                <Square className="size-4 fill-current" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim() || loadingThread}
                aria-label={t("thread.sendAria")}
                className="grid size-10 shrink-0 place-items-center rounded-lg bg-accent text-on-accent hover:bg-accent-hover disabled:opacity-40"
              >
                <ArrowUp className="size-5" aria-hidden="true" />
              </button>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
