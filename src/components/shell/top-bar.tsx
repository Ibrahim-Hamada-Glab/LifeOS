"use client";

import { Inbox, Keyboard, Languages, LogOut, Menu, MessageSquare, Moon, Search, Settings, Sun } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { LifeOSLogo, LifeOSMark } from "@/components/logo";
import { LANGUAGE_NAMES, otherLanguage } from "@/i18n/languages";
import { APP_NAME } from "@/lib/brand";
import { morePagesFor } from "@/lib/nav";
import { logOut } from "./log-out";
import { useShell } from "./shell-context";

const ICON_BUTTON =
  "size-10 shrink-0 place-items-center rounded-lg text-fg hover:bg-sheet aria-pressed:bg-sheet aria-[current=page]:bg-accent aria-[current=page]:text-on-accent [&_svg]:size-5";

function IconButton({ label, className = "grid", ...props }: { label: string } & ComponentProps<"button">) {
  return (
    <button type="button" aria-label={label} title={label} className={`${ICON_BUTTON} ${className}`} {...props} />
  );
}

/** The logo, the pages without a tab, and the controls that work on every page. */
export function TopBar({ canLogOut }: { canLogOut: boolean }) {
  const { t } = useTranslation(["shell", "common"]);
  const { isGuest, settings, saveSettings, openOverlay, toggleMenu, chatOpen, toggleChat, inboxCount, notify } =
    useShell();
  const pathname = usePathname();
  const nextTheme = settings.theme === "dark" ? "light" : "dark";
  const nextLanguage = otherLanguage(settings.language);
  const logOutLabel = isGuest ? t("endGuestSession") : t("logOut");

  return (
    <header className="flex h-16 shrink-0 items-center gap-1 px-2 sm:px-6 lg:px-10">
      <IconButton label={t("openMenu")} className="grid xl:hidden" onClick={toggleMenu}>
        <Menu />
      </IconButton>
      <Link href="/" className="flex shrink-0 items-center rounded-lg px-1 text-fg xl:px-0">
        {/* Below 360px the full logo would push Quick Capture off the screen. */}
        <span className="contents max-[360px]:hidden">
          <LifeOSLogo name={APP_NAME} />
        </span>
        <span className="hidden max-[360px]:block">
          <LifeOSMark className="h-7" />
          <span className="sr-only">{APP_NAME}</span>
        </span>
      </Link>
      <nav aria-label={t("moreNav")} className="ms-10 hidden items-center gap-1 xl:flex">
        {morePagesFor(isGuest).map(({ href, labelKey }) => (
          <Link
            key={href}
            href={href}
            aria-current={pathname.startsWith(href) ? "page" : undefined}
            data-inbox-target={href === "/inbox" ? "" : undefined}
            className="flex h-10 items-center gap-1.5 rounded-lg px-3 text-[15px] font-medium text-fg hover:bg-sheet aria-[current=page]:bg-accent aria-[current=page]:text-on-accent"
          >
            <span>{t(labelKey)}</span>
            {href === "/inbox" && inboxCount > 0 && (
              <span className="rounded-full bg-fg px-1.5 py-0.5 text-[11px] leading-none font-semibold text-ground">
                <bdi>{inboxCount}</bdi>
              </span>
            )}
          </Link>
        ))}
      </nav>
      <div className="ms-auto flex items-center">
        <IconButton label={`${t("common:actions.search")} (Ctrl K)`} onClick={() => openOverlay("palette")}>
          <Search />
        </IconButton>
        <IconButton label={t("keyboardShortcuts")} className="hidden lg:grid" onClick={() => openOverlay("help")}>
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
        <IconButton label={t("nav.chat")} className="hidden sm:grid" aria-pressed={chatOpen} onClick={toggleChat}>
          <MessageSquare />
        </IconButton>
        <Link
          href="/settings"
          aria-label={t("nav.settings")}
          title={t("nav.settings")}
          aria-current={pathname.startsWith("/settings") ? "page" : undefined}
          className={`${ICON_BUTTON} hidden xl:grid`}
        >
          <Settings aria-hidden="true" />
        </Link>
        {canLogOut && (
          <IconButton
            label={logOutLabel}
            className="hidden xl:grid"
            onClick={() => void logOut(notify, t("logOutFailed"))}
          >
            <LogOut />
          </IconButton>
        )}
        <button
          type="button"
          onClick={() => openOverlay("inbox")}
          aria-label={t("quickCapture")}
          title={t("quickCapture")}
          className="ms-2 inline-flex h-10 shrink-0 items-center gap-2 rounded-lg bg-accent px-2.5 text-sm font-semibold text-on-accent hover:bg-accent-hover lg:px-4"
        >
          <Inbox className="size-5 lg:size-4" data-inbox-target="" aria-hidden="true" />
          <span className="hidden lg:inline">{t("quickCaptureShort")}</span>
        </button>
      </div>
    </header>
  );
}
