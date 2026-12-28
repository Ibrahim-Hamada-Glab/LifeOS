import {
  CalendarDays,
  ChartColumn,
  CircleCheckBig,
  FileText,
  FolderKanban,
  GraduationCap,
  Inbox,
  LayoutDashboard,
  MessageSquare,
  Repeat,
  Settings,
} from "lucide-react";

const NAV_ITEMS = [
  { href: "/", labelKey: "nav.dashboard", icon: LayoutDashboard },
  { href: "/inbox", labelKey: "nav.inbox", icon: Inbox },
  { href: "/notes", labelKey: "nav.notes", icon: FileText },
  { href: "/lessons", labelKey: "nav.lessons", icon: GraduationCap, ownerOnly: true },
  { href: "/tasks", labelKey: "nav.tasks", icon: CircleCheckBig },
  { href: "/calendar", labelKey: "nav.calendar", icon: CalendarDays },
  { href: "/habits", labelKey: "nav.habits", icon: Repeat },
  { href: "/projects", labelKey: "nav.projects", icon: FolderKanban },
  { href: "/insights", labelKey: "nav.insights", icon: ChartColumn },
  { href: "/chat", labelKey: "nav.chat", icon: MessageSquare },
  { href: "/settings", labelKey: "nav.settings", icon: Settings },
] as const;

/** The sections this person can open. src/proxy.ts refuses guests on the owner's own sections. */
export const navItemsFor = (isGuest: boolean) => NAV_ITEMS.filter((item) => !(isGuest && "ownerOnly" in item));
