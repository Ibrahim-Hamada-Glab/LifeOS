"use client";

import { Keyboard, MessageSquare, Moon, PanelLeft, PilcrowLeft, PilcrowRight, Search, Sun } from "lucide-react";
import type { ComponentProps } from "react";
import { useShell } from "./shell-context";

function IconButton({ label, className = "", ...props }: { label: string } & ComponentProps<"button">) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`grid size-10 shrink-0 place-items-center rounded-lg text-muted hover:bg-indigo-500/10 hover:text-fg aria-pressed:bg-indigo-500/15 aria-pressed:text-accent-fg [&_svg]:size-5 ${className}`}
      {...props}
    />
  );
}

export function TopBar() {
  const { settings, saveSettings, openOverlay, toggleSidebar, chatOpen, toggleChat } = useShell();
  const nextTheme = settings.theme === "dark" ? "light" : "dark";
  const nextDirection = settings.direction === "ltr" ? "rtl" : "ltr";

  return (
    <header className="flex h-14 shrink-0 items-center gap-1 border-b border-line bg-surface px-2 sm:px-3">
      <IconButton label="Toggle sidebar" onClick={toggleSidebar}>
        <PanelLeft className="rtl:-scale-x-100" />
      </IconButton>
      <button
        type="button"
        onClick={() => openOverlay("palette")}
        className="ms-1 flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-line bg-bg px-3 text-sm text-muted hover:border-accent sm:max-w-sm"
      >
        <Search className="size-4 shrink-0" aria-hidden="true" />
        <span className="truncate">Search</span>
        <kbd className="ms-auto hidden font-sans text-xs sm:inline">Ctrl K</kbd>
      </button>
      <div className="ms-auto flex items-center">
        <IconButton label="Keyboard shortcuts" className="hidden sm:grid" onClick={() => openOverlay("help")}>
          <Keyboard />
        </IconButton>
        <IconButton
          label={`Switch to ${nextDirection === "rtl" ? "right-to-left" : "left-to-right"} layout`}
          onClick={() => saveSettings({ direction: nextDirection })}
        >
          {nextDirection === "rtl" ? <PilcrowLeft /> : <PilcrowRight />}
        </IconButton>
        <IconButton label={`Switch to ${nextTheme} mode`} onClick={() => saveSettings({ theme: nextTheme })}>
          {nextTheme === "light" ? <Sun /> : <Moon />}
        </IconButton>
        <IconButton label="AI Chat" aria-pressed={chatOpen} onClick={toggleChat}>
          <MessageSquare />
        </IconButton>
      </div>
    </header>
  );
}
