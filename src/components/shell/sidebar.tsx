"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LifeOSLogo } from "@/components/logo";
import { APP_NAME } from "@/lib/brand";
import { NAV_ITEMS } from "@/lib/nav";

/** Brand header and navigation, shared by the desktop sidebar and the mobile drawer. */
export function SidebarContent({ collapsed = false, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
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
            </Link>
          );
        })}
      </nav>
    </>
  );
}
