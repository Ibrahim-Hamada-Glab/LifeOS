"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { areaTabsFor, areaOf, type Area } from "@/lib/nav";
import { useShell } from "./shell-context";

/** The area on screen, or null on the pages without a tab, such as Calendar. */
export function useArea(): Area | null {
  return areaOf(usePathname(), useSearchParams().get("tab"));
}

function TabPending() {
  const { t } = useTranslation("shell");
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return <progress aria-label={t("loading")} className="loading-spinner ms-auto shrink-0" />;
}

/**
 * The areas of life as index tabs. The open tab is taller and has the page's color, so together they read as the mark.
 * From 768px the tabs stand on the page. On a phone they hang under it, within reach of a thumb.
 */
export function AreaTabs({ place }: { place: "top" | "bottom" }) {
  const { t } = useTranslation("shell");
  const { isGuest } = useShell();
  const current = useArea();
  const top = place === "top";
  return (
    <nav
      aria-label={t("areasNav")}
      className={
        top
          ? "hidden h-16 shrink-0 items-end gap-1.5 px-6 lg:px-10 md:flex"
          : "flex h-[calc(4.75rem+env(safe-area-inset-bottom))] shrink-0 items-start gap-1 md:hidden"
      }
    >
      {areaTabsFor(isGuest).map(({ area, href, labelKey, icon: Icon }) => {
        const active = area === current;
        const label = t(labelKey);
        return (
          <Link
            key={area}
            href={href}
            aria-current={active ? "page" : undefined}
            aria-label={top ? undefined : label}
            data-area={area}
            className={`area-tab flex min-w-0 flex-1 items-center font-display font-bold ${
              top ? `gap-2.5 px-4 text-lg ${active ? "h-16" : "h-12"}` : `justify-center ${active ? "h-16" : "h-13"}`
            }`}
          >
            <Icon className={`shrink-0 ${top ? "size-5" : "size-6"} ${area === "today" ? "mark-flip" : ""}`} aria-hidden="true" />
            {top && <span className="truncate">{label}</span>}
            {top && <TabPending />}
          </Link>
        );
      })}
    </nav>
  );
}
