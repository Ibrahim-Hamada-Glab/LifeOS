"use client";

import { MessageSquare, X } from "lucide-react";
import { useShell } from "./shell-context";

export function ChatPanel() {
  const { toggleChat } = useShell();
  return (
    <aside
      aria-label="AI Chat"
      className="fixed inset-y-0 end-0 z-20 flex w-full flex-col border-s border-line bg-surface sm:w-80 lg:static"
    >
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-line ps-4 pe-2">
        <h2 className="font-semibold">AI Chat</h2>
        <button
          type="button"
          aria-label="Close AI Chat"
          onClick={toggleChat}
          className="grid size-10 place-items-center rounded-lg text-muted hover:bg-indigo-500/10 hover:text-fg"
        >
          <X className="size-5" />
        </button>
      </div>
      <div className="grid flex-1 place-content-center justify-items-center gap-2 p-6 text-center text-sm text-muted">
        <MessageSquare className="size-6" aria-hidden="true" />
        <p>
          <bdi>AI Chat is not connected yet. It arrives in a later phase.</bdi>
        </p>
      </div>
    </aside>
  );
}
