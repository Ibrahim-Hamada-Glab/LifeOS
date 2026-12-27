import {
  CalendarDays,
  ChartColumn,
  CircleCheckBig,
  FileText,
  FolderKanban,
  Inbox,
  LayoutDashboard,
  MessageSquare,
  Repeat,
  Settings,
} from "lucide-react";

export const NAV_ITEMS = [
  { href: "/", labelKey: "nav.dashboard", icon: LayoutDashboard },
  { href: "/inbox", labelKey: "nav.inbox", icon: Inbox },
  { href: "/notes", labelKey: "nav.notes", icon: FileText },
  { href: "/tasks", labelKey: "nav.tasks", icon: CircleCheckBig },
  { href: "/calendar", labelKey: "nav.calendar", icon: CalendarDays },
  { href: "/habits", labelKey: "nav.habits", icon: Repeat },
  { href: "/projects", labelKey: "nav.projects", icon: FolderKanban },
  { href: "/insights", labelKey: "nav.insights", icon: ChartColumn },
  { href: "/chat", labelKey: "nav.chat", icon: MessageSquare },
  { href: "/settings", labelKey: "nav.settings", icon: Settings },
] as const;
