"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ChatContext } from "@/app/api/chat/_lib/types";
import { useOptionalChatSlideOver } from "./chat-context";
import { ChatPanelContent } from "./chat-panel-content";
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
 * Triggered via `Ctrl/Cmd + J`, `open`/`onOpenChange` props, or `<ChatSlideOverProvider>`.
 */
export function ChatSlideOver({
  open: controlledOpen,
  onOpenChange,
  context: propContext,
  initialSessionId = null,
  disableShortcut = false,
}: ChatSlideOverProps) {
  const { t } = useTranslation("chat");
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedOutsideRef = useRef(false);
  const ctxController = useOptionalChatSlideOver();

  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(initialSessionId);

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

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  const mergedContext: ChatContext = {
    ...(ctxController?.activeContext ?? {}),
    ...(propContext ?? {}),
  };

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
      {isOpen && (
        <ChatPanelContent
          titleId={titleId}
          sessionId={sessionId}
          onSessionIdChange={setSessionId}
          onClose={() => setOpen(false)}
          closeTitle={t("panel.closeWithShortcut")}
          shortcutHint="Ctrl J"
          context={mergedContext}
        />
      )}
    </dialog>
  );
}

export default ChatSlideOver;
