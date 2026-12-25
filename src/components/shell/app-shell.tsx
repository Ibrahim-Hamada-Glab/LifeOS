"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { FloatingMiniTimer } from "@/components/focus/floating-mini-timer";
import { QuickCaptureDialog } from "@/components/inbox/quick-capture-dialog";
import { Modal } from "@/components/modal";
import {
  consumeRouterCacheStale,
  onImmediateRouterRefresh,
  setActivePathname,
} from "@/lib/router-cache";
import { ChatPanel } from "./chat-panel";
import { CommandPalette } from "./command-palette";
import { GuestSession } from "./guest-session";
import { QuickAddDialog } from "./quick-add-dialog";
import { RouteLoadingRegion } from "./route-loading";
import { useShell } from "./shell-context";
import { ShortcutsDialog } from "./shortcuts-dialog";
import { SidebarContent } from "./sidebar";
import { TopBar } from "./top-bar";

const MAIN_ID = "main-content";

function RouterCacheSync() {
  const pathname = usePathname();
  const router = useRouter();
  const prevPathnameRef = useRef<string | null>(null);

  useEffect(() => {
    setActivePathname(pathname);
    const prev = prevPathnameRef.current;
    prevPathnameRef.current = pathname;
    if (prev !== null && prev !== pathname && consumeRouterCacheStale()) {
      router.refresh();
    }
  }, [pathname, router]);

  useEffect(() => {
    const unsubscribe = onImmediateRouterRefresh(() => router.refresh());
    return () => {
      unsubscribe();
      setActivePathname(null);
    };
  }, [router]);

  return null;
}

function ActiveOverlay({ canLogOut }: { canLogOut: boolean }) {
  const { t } = useTranslation("shell");
  const { overlay, closeOverlay } = useShell();
  switch (overlay) {
    case "palette":
      return <CommandPalette onClose={closeOverlay} />;
    case "note":
    case "task":
      return <QuickAddDialog key={overlay} kind={overlay} onClose={closeOverlay} />;
    case "inbox":
      return <QuickCaptureDialog onClose={closeOverlay} />;
    case "help":
      return <ShortcutsDialog onClose={closeOverlay} />;
    case "drawer":
      return (
        <Modal
          label={t("navigation")}
          onClose={closeOverlay}
          className="drawer me-auto h-dvh max-h-none w-72 max-w-[85vw] border-e border-line bg-surface"
        >
          <div className="flex h-full flex-col">
            <SidebarContent canLogOut={canLogOut} onNavigate={closeOverlay} />
          </div>
        </Modal>
      );
    case null:
      return null;
  }
}

export function AppShell({ canLogOut, children }: { canLogOut: boolean; children: ReactNode }) {
  const { t } = useTranslation("shell");
  const { isGuest, settings, chatOpen, notice } = useShell();
  if (usePathname() === "/login") return children;
  return (
    <div className="flex h-dvh">
      <a
        href={`#${MAIN_ID}`}
        className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-accent focus:px-4 focus:py-2.5 focus:text-sm focus:font-medium focus:text-white"
      >
        {t("skipToContent")}
      </a>
      <RouterCacheSync />
      <RouteLoadingRegion />
      <aside
        className={`hidden shrink-0 flex-col border-e border-line bg-surface transition-[width] duration-200 md:flex ${
          settings.sidebarCollapsed ? "w-16" : "w-60"
        }`}
      >
        <SidebarContent canLogOut={canLogOut} collapsed={settings.sidebarCollapsed} />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        {isGuest && <GuestSession />}
        <TopBar />
        {/* relative keeps visually hidden labels inside this scroll area, so the page gets no second scrollbar.
            No tabIndex: a click on blank space would focus main, and chat and notes would not return focus. */}
        <main id={MAIN_ID} className="relative flex-1 overflow-y-auto p-4 sm:p-8">
          {children}
        </main>
      </div>
      {chatOpen && <ChatPanel />}
      <FloatingMiniTimer />
      <ActiveOverlay canLogOut={canLogOut} />
      <div role="status" className="pointer-events-none fixed inset-x-0 bottom-6 z-30 flex justify-center px-4">
        {notice && (
          <p className="rounded-lg border border-line bg-surface px-4 py-2.5 text-sm shadow-lg">{notice}</p>
        )}
      </div>
    </div>
  );
}
