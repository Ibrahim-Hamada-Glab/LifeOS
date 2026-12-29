"use client";

import { LogOut } from "lucide-react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useTranslation } from "react-i18next";
import { LifeOSLogo } from "@/components/logo";
import { APP_NAME } from "@/lib/brand";
import { navItemsFor } from "@/lib/nav";
import { logOut } from "./log-out";
import { useShell } from "./shell-context";

function NavLinkPending() {
  const { t } = useTranslation("shell");
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return <progress aria-label={t("loading")} className="loading-spinner ms-auto shrink-0" />;
}

/** Every page in one list, inside the drawer. */
export function MenuContent({ canLogOut, onNavigate }: { canLogOut: boolean; onNavigate: () => void }) {
  const { t } = useTranslation("shell");
  const { isGuest, inboxCount, notify } = useShell();
  const pathname = usePathname();

  return (
    <>
      <Link href="/" onClick={onNavigate} className="flex h-16 shrink-0 items-center px-5">
        <LifeOSLogo name={APP_NAME} />
      </Link>
      <nav aria-label={t("mainNav")} className="flex-1 space-y-1 overflow-y-auto p-3">
        {navItemsFor(isGuest).map(({ href, labelKey, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            onClick={onNavigate}
            aria-current={(href === "/" ? pathname === "/" : pathname.startsWith(href)) ? "page" : undefined}
            className="flex h-11 items-center gap-3 rounded-lg px-3 text-[15px] font-medium text-fg hover:bg-accent/15 aria-[current=page]:bg-accent aria-[current=page]:text-on-accent"
          >
            <Icon className={`size-5 shrink-0 ${href === "/" ? "mark-flip" : ""}`} aria-hidden="true" />
            <span className="truncate">{t(labelKey)}</span>
            {href === "/inbox" && inboxCount > 0 && (
              <span className="ms-auto rounded-full bg-fg px-1.5 py-0.5 text-[11px] leading-none font-semibold text-surface">
                <bdi>{inboxCount}</bdi>
              </span>
            )}
            <NavLinkPending />
          </Link>
        ))}
      </nav>
      {canLogOut && (
        <div className="shrink-0 border-t border-line p-3">
          <button
            type="button"
            onClick={() => void logOut(notify, t("logOutFailed"))}
            className="flex h-11 w-full items-center gap-3 rounded-lg px-3 text-[15px] font-medium text-muted hover:bg-accent/10 hover:text-fg"
          >
            <LogOut className="size-5 shrink-0" aria-hidden="true" />
            <span className="truncate">{isGuest ? t("endGuestSession") : t("logOut")}</span>
          </button>
        </div>
      )}
    </>
  );
}
