"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { NAMESPACES } from "@/i18n/create-i18n";
import { directionOf } from "@/i18n/languages";
import { loadResources } from "@/i18n/load";
import { apiFetch } from "@/lib/client-api";
import { createSaveQueue } from "@/lib/settings-patch";
import { matchShortcut } from "@/lib/shortcuts";
import type { AppSettings } from "@/services/settings";

export type Overlay = "palette" | "note" | "task" | "inbox" | "help" | "drawer";

type Shell = {
  isGuest: boolean;
  settings: AppSettings;
  saveSettings: (patch: Partial<AppSettings>) => void;
  overlay: Overlay | null;
  openOverlay: (overlay: Overlay) => void;
  closeOverlay: () => void;
  /** Due date a new quick task starts with, or "" for none. Set by the page on screen. */
  quickTaskDueDate: string;
  setQuickTaskDueDate: (isoDate: string) => void;
  inboxCount: number;
  setInboxCount: (count: number) => void;
  adjustInboxCount: (delta: number) => void;
  toggleMenu: () => void;
  chatOpen: boolean;
  toggleChat: () => void;
  notice: string;
  notify: (message: string) => void;
};

const ShellContext = createContext<Shell | null>(null);

const THEME_FADE_MS = 250;
/** A little longer than --flip-time in globals.css, so the flip always finishes. */
const DIRECTION_FLIP_MS = 320;
const NOTICE_MS = 4000;

export function useShell(): Shell {
  const shell = useContext(ShellContext);
  if (!shell) throw new Error("useShell must be used inside ShellProvider");
  return shell;
}

function applyToDocument(theme: AppSettings["theme"]) {
  const root = document.documentElement;
  if (root.dataset.theme !== theme) {
    root.dataset.themeSwitching = "";
    setTimeout(() => delete root.dataset.themeSwitching, THEME_FADE_MS);
  }
  root.dataset.theme = theme;
}

/** Turns the page. While it turns, the mark flips and the round corners change side. */
function applyDirection(dir: ReturnType<typeof directionOf>) {
  const root = document.documentElement;
  if (root.dir === dir) return;
  root.dataset.directionSwitching = "";
  setTimeout(() => delete root.dataset.directionSwitching, DIRECTION_FLIP_MS);
  root.dir = dir;
}

type ShellProviderProps = {
  initialSettings: AppSettings;
  isGuest: boolean;
  initialInboxCount?: number;
  children: ReactNode;
};

export function ShellProvider({
  initialSettings,
  isGuest,
  initialInboxCount = 0,
  children,
}: ShellProviderProps) {
  const { i18n } = useTranslation();
  const [settings, setSettings] = useState(initialSettings);
  const [enqueueSave] = useState(() =>
    createSaveQueue(initialSettings, (patch) =>
      apiFetch("/api/settings", { method: "PATCH", body: patch, forceRefresh: "language" in patch }),
    ),
  );
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [quickTaskDueDate, setQuickTaskDueDate] = useState("");
  const [inboxCount, setInboxCountState] = useState(initialInboxCount);
  const [chatOpen, setChatOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const noticeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => setInboxCountState(initialInboxCount), [initialInboxCount]);

  const setInboxCount = useCallback((count: number) => {
    setInboxCountState(Math.max(0, count));
  }, []);

  const adjustInboxCount = useCallback((delta: number) => {
    setInboxCountState((current) => Math.max(0, current + delta));
  }, []);

  const notify = useCallback((message: string) => {
    clearTimeout(noticeTimer.current);
    setNotice(message);
    noticeTimer.current = setTimeout(() => setNotice(""), NOTICE_MS);
  }, []);

  const saveSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      setSettings((current) => ({ ...current, ...patch }));
      void enqueueSave(patch, (undo) => {
        setSettings(undo);
        notify(i18n.t("shell:settingSaveFailed"));
      });
    },
    [enqueueSave, i18n, notify],
  );

  useEffect(() => applyToDocument(settings.theme), [settings.theme]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const language = settings.language;
      if (!i18n.hasResourceBundle(language, "common")) {
        const resources = await loadResources(language);
        if (cancelled) return;
        for (const ns of NAMESPACES) i18n.addResourceBundle(language, ns, resources[ns]);
      }
      await i18n.changeLanguage(language);
      if (cancelled) return;
      document.documentElement.lang = language;
      applyDirection(directionOf(language));
    })().catch(() => {
      if (!cancelled) notify(i18n.t("shell:languageLoadFailed"));
    });
    return () => {
      cancelled = true;
    };
  }, [settings.language, i18n, notify]);

  const toggleMenu = useCallback(() => setOverlay((current) => (current === "drawer" ? null : "drawer")), []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = matchShortcut(event);
      if (!action) return;
      event.preventDefault();
      if (event.repeat) return;
      if (action === "menu") toggleMenu();
      else setOverlay((current) => (current === action ? null : action));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleMenu]);

  const shell = useMemo<Shell>(
    () => ({
      isGuest,
      settings,
      saveSettings,
      overlay,
      openOverlay: setOverlay,
      closeOverlay: () => setOverlay(null),
      quickTaskDueDate,
      setQuickTaskDueDate,
      inboxCount,
      setInboxCount,
      adjustInboxCount,
      toggleMenu,
      chatOpen,
      toggleChat: () => setChatOpen((open) => !open),
      notice,
      notify,
    }),
    [
      isGuest,
      settings,
      saveSettings,
      overlay,
      quickTaskDueDate,
      inboxCount,
      setInboxCount,
      adjustInboxCount,
      toggleMenu,
      chatOpen,
      notice,
      notify,
    ],
  );

  return <ShellContext value={shell}>{children}</ShellContext>;
}
