"use client";

import { Inbox, Keyboard, Languages, MessageSquare, Moon, PanelLeft, Search, Sun } from "lucide-react";
import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { LANGUAGE_NAMES } from "@/i18n/languages";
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
  const { t } = useTranslation(["shell", "common"]);
  const { settings, saveSettings, openOverlay, toggleSidebar, chatOpen, toggleChat } = useShell();
  const nextTheme = settings.theme === "dark" ? "light" : "dark";
  const nextLanguage = settings.language === "en" ? "ar" : "en";

  return (
    <header className="flex h-14 shrink-0 items-center gap-1 border-b border-line bg-surface px-2 sm:px-3">
      <IconButton label={t("toggleSidebar")} onClick={toggleSidebar}>
        <PanelLeft className="rtl:-scale-x-100" />
      </IconButton>
      <button
        type="button"
        onClick={() => openOverlay("palette")}
        className="ms-1 flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-line bg-bg px-3 text-sm text-muted hover:border-accent sm:max-w-sm"
      >
        <Search className="size-4 shrink-0" aria-hidden="true" />
        <span className="truncate">{t("common:actions.search")}</span>
        <kbd className="ms-auto hidden font-sans text-xs sm:inline">Ctrl K</kbd>
      </button>
      <div className="ms-auto flex items-center">
        <IconButton label={t("quickCapture")} onClick={() => openOverlay("inbox")}>
          <Inbox />
        </IconButton>
        <IconButton label={t("keyboardShortcuts")} className="hidden sm:grid" onClick={() => openOverlay("help")}>
          <Keyboard />
        </IconButton>
        <IconButton label={LANGUAGE_NAMES[nextLanguage]} onClick={() => saveSettings({ language: nextLanguage })}>
          <Languages />
        </IconButton>
        <IconButton
          label={nextTheme === "light" ? t("switchToLight") : t("switchToDark")}
          onClick={() => saveSettings({ theme: nextTheme })}
        >
          {nextTheme === "light" ? <Sun /> : <Moon />}
        </IconButton>
        <IconButton label={t("nav.chat")} aria-pressed={chatOpen} onClick={toggleChat}>
          <MessageSquare />
        </IconButton>
      </div>
    </header>
  );
}
