"use client";

import { ExternalLink, MessageSquarePlus, Settings, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ChatContext, ChatSessionDTO } from "@/app/api/chat/_lib/types";
import { AiSettingsTab } from "@/components/settings/AiSettingsTab";
import { fetchChatSessions } from "./chat-client";
import {
  CHAT_SLIDE_OVER_EVENT,
  useOptionalChatSlideOver,
  type ChatSlideOverCommand,
} from "./chat-context";
import { ChatThreadView } from "./chat-thread-view";
import "./chat.css";

const LATIN_LETTER = /^[a-z]$/i;

function isCtrlOrCmdJ(event: KeyboardEvent): boolean {
  const mod = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
  if (!mod) return false;
  return LATIN_LETTER.test(event.key)
    ? event.key.toLowerCase() === "j"
    : event.code === "KeyJ";
}

export type ChatSlideOverProps = {
  /** Controlled open state. Omit to let ChatSlideOver manage its own state (and Ctrl/Cmd + J). */
  open?: boolean;
  /** Called whenever open state changes. */
  onOpenChange?: (open: boolean) => void;
  /** Optional workspace context (current note ID or project ID). */
  context?: ChatContext;
  /** Optional initial session ID to load. */
  initialSessionId?: string | null;
  /** Disable the global Ctrl/Cmd + J keyboard shortcut (default: false). */
  disableShortcut?: boolean;
};

/**
 * Standalone global AI Chat slide-over panel.
 * Triggered via `Ctrl/Cmd + J`, `open`/`onOpenChange` props, `<ChatSlideOverProvider>`,
 * or `openChatSlideOver()` / `toggleChatSlideOver()`.
 */
export function ChatSlideOver({
  open: controlledOpen,
  onOpenChange,
  context: propContext,
  initialSessionId = null,
  disableShortcut = false,
}: ChatSlideOverProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedOutsideRef = useRef(false);
  const ctxController = useOptionalChatSlideOver();

  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const [eventContext, setEventContext] = useState<ChatContext | undefined>(undefined);
  const [sessionId, setSessionId] = useState<string | null>(initialSessionId);
  const [sessions, setSessions] = useState<ChatSessionDTO[]>([]);
  const [showSettings, setShowSettings] = useState(false);

  const isOpen =
    controlledOpen !== undefined
      ? controlledOpen
      : ctxController
        ? ctxController.open
        : uncontrolledOpen;

  const setOpen = useCallback(
    (next: boolean) => {
      if (controlledOpen === undefined) {
        if (ctxController) ctxController.setOpen(next);
        else setUncontrolledOpen(next);
      }
      onOpenChange?.(next);
    },
    [controlledOpen, ctxController, onOpenChange],
  );

  // Listen for global Ctrl/Cmd + J shortcut
  useEffect(() => {
    if (disableShortcut) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isCtrlOrCmdJ(event)) return;
      event.preventDefault();
      if (event.repeat) return;
      setOpen(!isOpen);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [disableShortcut, isOpen, setOpen]);

  // Listen for imperative custom events (openChatSlideOver / closeChatSlideOver / toggleChatSlideOver)
  useEffect(() => {
    const onCommand = (event: Event) => {
      const detail = (event as CustomEvent<ChatSlideOverCommand>).detail;
      if (!detail) return;
      if (detail.action === "open") {
        if (detail.context) setEventContext(detail.context);
        if (detail.sessionId !== undefined) setSessionId(detail.sessionId);
        setOpen(true);
      } else if (detail.action === "close") {
        setOpen(false);
      } else if (detail.action === "toggle") {
        if (detail.context) setEventContext(detail.context);
        setOpen(!isOpen);
      }
    };
    window.addEventListener(CHAT_SLIDE_OVER_EVENT, onCommand);
    return () => window.removeEventListener(CHAT_SLIDE_OVER_EVENT, onCommand);
  }, [isOpen, setOpen]);

  // Synchronize native <dialog> top-layer modal state
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen) {
      if (!dialog.open) dialog.showModal();
      fetchChatSessions()
        .then(setSessions)
        .catch(() => {});
    } else if (dialog.open) {
      dialog.close();
      setShowSettings(false);
    }
  }, [isOpen]);

  const mergedContext: ChatContext = {
    ...(ctxController?.activeContext ?? {}),
    ...(propContext ?? {}),
    ...(eventContext ?? {}),
  };

  function handleSessionChange(nextId: string, title: string, created: boolean) {
    setSessionId(nextId);
    setSessions((prev) => {
      const now = new Date().toISOString();
      const existing = prev.find((s) => s.id === nextId);
      if (existing) {
        const updated = { ...existing, title, updatedAt: now };
        return [updated, ...prev.filter((s) => s.id !== nextId)];
      }
      if (created || !existing) {
        return [{ id: nextId, title, createdAt: now, updatedAt: now }, ...prev];
      }
      return prev;
    });
  }

  function isPointerOutside(event: React.PointerEvent<HTMLDialogElement>): boolean {
    const dialog = dialogRef.current;
    if (!dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="chat-slide-over border-s border-line bg-bg text-fg shadow-2xl"
      onCancel={(event) => {
        event.preventDefault();
        setOpen(false);
      }}
      onPointerDown={(event) => {
        pressedOutsideRef.current = isPointerOutside(event);
      }}
      onPointerUp={(event) => {
        if (pressedOutsideRef.current && isPointerOutside(event)) {
          setOpen(false);
        }
        pressedOutsideRef.current = false;
      }}
    >
      {/* Header */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line bg-surface ps-4 pe-2">
        <div className="flex min-w-0 items-center gap-2">
          <Sparkles className="size-4 shrink-0 text-accent-fg" aria-hidden="true" />
          <h1 id={titleId} className="truncate text-sm font-semibold">
            AI Chat
          </h1>
          <kbd className="hidden rounded border border-line bg-bg px-1.5 py-0.5 font-sans text-[11px] text-muted sm:inline">
            Ctrl J
          </kbd>
        </div>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            aria-label="New chat"
            title="New chat"
            onClick={() => {
              setSessionId(null);
              setShowSettings(false);
            }}
            className="grid size-9 place-items-center rounded-lg text-muted hover:bg-indigo-500/10 hover:text-fg"
          >
            <MessageSquarePlus className="size-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-label="AI settings"
            aria-pressed={showSettings}
            title="AI settings"
            onClick={() => setShowSettings((current) => !current)}
            className="grid size-9 place-items-center rounded-lg text-muted hover:bg-indigo-500/10 hover:text-fg aria-pressed:bg-indigo-500/15 aria-pressed:text-accent-fg"
          >
            <Settings className="size-4" aria-hidden="true" />
          </button>

          <Link
            href={sessionId ? `/chat?session=${encodeURIComponent(sessionId)}` : "/chat"}
            aria-label="Open full-page AI Chat"
            title="Open full-page AI Chat"
            onClick={() => setOpen(false)}
            className="grid size-9 place-items-center rounded-lg text-muted hover:bg-indigo-500/10 hover:text-fg"
          >
            <ExternalLink className="size-4" aria-hidden="true" />
          </Link>

          <button
            type="button"
            aria-label="Close AI Chat"
            title="Close (Esc)"
            onClick={() => setOpen(false)}
            className="grid size-9 place-items-center rounded-lg text-muted hover:bg-indigo-500/10 hover:text-fg"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Thread quick switcher */}
      {!showSettings && sessions.length > 0 && (
        <div className="flex shrink-0 items-center gap-2 border-b border-line bg-surface/60 px-3 py-2">
          <label htmlFor={`${titleId}-thread`} className="sr-only">
            Switch conversation thread
          </label>
          <select
            id={`${titleId}-thread`}
            value={sessionId ?? ""}
            onChange={(event) => setSessionId(event.target.value || null)}
            dir="auto"
            className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-bg px-2.5 text-xs text-fg"
          >
            <option value="">New conversation</option>
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Body */}
      {isOpen && (
        showSettings ? (
          <div className="flex-1 overflow-y-auto p-4">
            <AiSettingsTab onSaved={() => setShowSettings(false)} />
          </div>
        ) : (
          <ChatThreadView
            sessionId={sessionId}
            onSessionChange={handleSessionChange}
            externalContext={mergedContext}
            compact
            autoFocusInput
            onOpenSettings={() => setShowSettings(true)}
          />
        )
      )}
    </dialog>
  );
}

export default ChatSlideOver;
