"use client";

import { LogOut } from "lucide-react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { LifeOSLogo } from "@/components/logo";
import { APP_NAME } from "@/lib/brand";
import { ApiError, apiFetch } from "@/lib/client-api";
import { NAV_ITEMS } from "@/lib/nav";
import { useShell } from "./shell-context";

async function logOut(onError: (message: string) => void) {
  try {
    await apiFetch("/api/auth/logout", { method: "POST" });
  } catch (error) {
    // An expired session is already logged out.
    if (!(error instanceof ApiError && error.status === 401)) return onError("Could not log out. Try again.");
  }
  // A full page load, so no data stays in memory.
  window.location.assign("/login");
}

function NavLinkPending({ collapsed }: { collapsed: boolean }) {
  const { pending } = useLinkStatus();
  if (!pending || collapsed) return null;
  return <progress aria-label="Loading" className="loading-spinner ms-auto shrink-0" />;
}

/** Brand header and navigation, shared by the desktop sidebar and the mobile drawer. */
export function SidebarContent({
  canLogOut,
  collapsed = false,
  onNavigate,
}: {
  canLogOut: boolean;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const { isGuest, notify } = useShell();
  const logOutLabel = isGuest ? "End guest session" : "Log out";
  const pathname = usePathname();
  const labelClass = collapsed ? "sr-only" : "truncate";

  return (
    <>
      <Link href="/" onClick={onNavigate} className="flex h-14 shrink-0 items-center gap-3 px-4">
        <LifeOSLogo className="size-8 shrink-0" />
        <span className={`text-lg font-semibold tracking-tight ${labelClass}`}>{APP_NAME}</span>
      </Link>
      <nav aria-label="Main" className="flex-1 space-y-1 overflow-y-auto p-3">
        {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
          const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              title={collapsed ? label : undefined}
              className={`flex h-10 items-center gap-3 rounded-lg px-2.5 text-sm font-medium ${
                active ? "bg-indigo-500/15 text-accent-fg" : "text-muted hover:bg-indigo-500/10 hover:text-fg"
              }`}
            >
              <Icon className="size-5 shrink-0" aria-hidden="true" />
              <span className={labelClass}>{label}</span>
              <NavLinkPending collapsed={collapsed} />
            </Link>
          );
        })}
      </nav>
      {canLogOut && (
        <div className="shrink-0 border-t border-line p-3">
          <button
            type="button"
            onClick={() => logOut(notify)}
            title={collapsed ? logOutLabel : undefined}
            className="flex h-10 w-full items-center gap-3 rounded-lg px-2.5 text-sm font-medium text-muted hover:bg-indigo-500/10 hover:text-fg"
          >
            <LogOut className="size-5 shrink-0" aria-hidden="true" />
            <span className={labelClass}>{logOutLabel}</span>
          </button>
        </div>
      )}
    </>
  );
}
