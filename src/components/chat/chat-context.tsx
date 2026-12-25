"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { ChatContext } from "@/app/api/chat/_lib/types";

export const CHAT_SLIDE_OVER_EVENT = "lifeos:chat-slide-over";

export type ChatSlideOverCommand =
  | { action: "open"; context?: ChatContext; sessionId?: string | null }
  | { action: "close" }
  | { action: "toggle"; context?: ChatContext };

export type ChatSlideOverController = {
  open: boolean;
  setOpen: (open: boolean) => void;
  openChat: (context?: ChatContext) => void;
  closeChat: () => void;
  toggleChat: () => void;
  activeContext: ChatContext;
  setActiveContext: (context: ChatContext) => void;
};

const ChatSlideOverContext = createContext<ChatSlideOverController | null>(null);

/** Dispatches a global open/close/toggle event so any page can control <ChatSlideOver /> without a provider. */
function emitSlideOverCommand(detail: ChatSlideOverCommand) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<ChatSlideOverCommand>(CHAT_SLIDE_OVER_EVENT, { detail }));
  }
}

export function openChatSlideOver(context?: ChatContext, sessionId?: string | null) {
  emitSlideOverCommand({ action: "open", context, sessionId });
}

export function closeChatSlideOver() {
  emitSlideOverCommand({ action: "close" });
}

export function toggleChatSlideOver(context?: ChatContext) {
  emitSlideOverCommand({ action: "toggle", context });
}

export function useOptionalChatSlideOver(): ChatSlideOverController | null {
  return useContext(ChatSlideOverContext);
}

export function useChatSlideOver(): ChatSlideOverController {
  const ctx = useContext(ChatSlideOverContext);
  if (!ctx) {
    throw new Error("useChatSlideOver must be used inside ChatSlideOverProvider");
  }
  return ctx;
}

export function ChatSlideOverProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [activeContext, setActiveContext] = useState<ChatContext>({});

  const openChat = useCallback((context?: ChatContext) => {
    if (context) setActiveContext(context);
    setOpen(true);
  }, []);

  const closeChat = useCallback(() => setOpen(false), []);
  const toggleChat = useCallback(() => setOpen((current) => !current), []);

  const value = useMemo<ChatSlideOverController>(
    () => ({
      open,
      setOpen,
      openChat,
      closeChat,
      toggleChat,
      activeContext,
      setActiveContext,
    }),
    [open, openChat, closeChat, toggleChat, activeContext],
  );

  return <ChatSlideOverContext value={value}>{children}</ChatSlideOverContext>;
}
