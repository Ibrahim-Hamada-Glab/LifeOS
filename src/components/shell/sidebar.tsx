"use client";

import { LogOut } from "lucide-react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useTranslation } from "react-i18next";
import { clearStoredFocusSession } from "@/components/focus/focus-context";
import { LifeOSLogo } from "@/components/logo";
import { APP_NAME } from "@/lib/brand";
import { ApiError, apiFetch } from "@/lib/client-api";
import { navItemsFor } from "@/lib/nav";
import { useShell } from "./shell-context";

async function logOut(onError: (message: string) => void, errorMessage: string) {
  try {
    await apiFetch("/api/auth/logout", { method: "POST" });
  } catch (error) {
    // An expired session is already logged out.
    if (!(error instanceof ApiError && error.status === 401)) return onError(errorMessage);
  }
  // Clear client-side session cache and do a full page load, so no data stays in memory.
  clearStoredFocusSession();
  window.location.assign("/login");
}

function NavLinkPending({ collapsed }: { collapsed: boolean }) {
  const { t } = useTranslation("shell");
  const { pending } = useLinkStatus();
  if (!pending || collapsed) return null;
  return <progress aria-label={t("loading")} className="loading-spinner ms-auto shrink-0" />;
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
  const { t } = useTranslation("shell");
  const { isGuest, inboxCount, notify } = useShell();
  const logOutLabel = isGuest ? t("endGuestSession") : t("logOut");
  const pathname = usePathname();
  const labelClass = collapsed ? "sr-only" : "truncate";

  return (
    <>
      <Link href="/" onClick={onNavigate} className="flex h-14 shrink-0 items-center gap-3 px-4">
        <LifeOSLogo className="size-8 shrink-0" />
        <span className={`text-lg font-semibold tracking-tight ${labelClass}`}>{APP_NAME}</span>
      </Link>
      <nav aria-label={t("mainNav")} className="flex-1 space-y-1 overflow-y-auto p-3">
        {navItemsFor(isGuest).map(({ href, labelKey, icon: Icon }) => {
          const label = t(labelKey);
          const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
          const showBadge = href === "/inbox" && inboxCount > 0;
          return (
            <Link
              key={href}
              href={href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              title={collapsed ? (showBadge ? `${label} (${inboxCount})` : label) : undefined}
              className={`relative flex h-10 items-center gap-3 rounded-lg px-2.5 text-sm font-medium ${
                active ? "bg-indigo-500/15 text-accent-fg" : "text-muted hover:bg-indigo-500/10 hover:text-fg"
              }`}
            >
              <Icon className="size-5 shrink-0" aria-hidden="true" />
              <span className={labelClass}>{label}</span>
              {showBadge &&
                (collapsed ? (
                  <span
                    aria-hidden="true"
                    className="absolute top-2 end-2 size-2 rounded-full bg-accent"
                  />
                ) : (
                  <span className="ms-auto rounded-full bg-indigo-500/15 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-accent-fg">
                    <bdi>{inboxCount}</bdi>
                  </span>
                ))}
              <NavLinkPending collapsed={collapsed} />
            </Link>
          );
        })}
      </nav>
      {canLogOut && (
        <div className="shrink-0 border-t border-line p-3">
          <button
            type="button"
            onClick={() => logOut(notify, t("logOutFailed"))}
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
