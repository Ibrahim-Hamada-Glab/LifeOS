"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Modal } from "@/components/modal";
import { ChatPanel } from "./chat-panel";
import { CommandPalette } from "./command-palette";
import { QuickAddDialog } from "./quick-add-dialog";
import { useShell } from "./shell-context";
import { ShortcutsDialog } from "./shortcuts-dialog";
import { SidebarContent } from "./sidebar";
import { TopBar } from "./top-bar";

function ActiveOverlay({ canLogOut }: { canLogOut: boolean }) {
  const { overlay, closeOverlay } = useShell();
  switch (overlay) {
    case "palette":
      return <CommandPalette onClose={closeOverlay} />;
    case "note":
    case "task":
      return <QuickAddDialog key={overlay} kind={overlay} onClose={closeOverlay} />;
    case "help":
      return <ShortcutsDialog onClose={closeOverlay} />;
    case "drawer":
      return (
        <Modal
          label="Navigation"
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
  const { settings, chatOpen, notice } = useShell();
  if (usePathname() === "/login") return children;
  return (
    <div className="flex h-dvh">
      <aside
        className={`hidden shrink-0 flex-col border-e border-line bg-surface transition-[width] duration-200 md:flex ${
          settings.sidebarCollapsed ? "w-16" : "w-60"
        }`}
      >
        <SidebarContent canLogOut={canLogOut} collapsed={settings.sidebarCollapsed} />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <main className="flex-1 overflow-y-auto p-4 sm:p-8">{children}</main>
      </div>
      {chatOpen && <ChatPanel />}
      <ActiveOverlay canLogOut={canLogOut} />
      <div role="status" className="pointer-events-none fixed inset-x-0 bottom-6 z-30 flex justify-center px-4">
        {notice && (
          <p className="rounded-lg border border-line bg-surface px-4 py-2.5 text-sm shadow-lg">{notice}</p>
        )}
      </div>
    </div>
  );
}
