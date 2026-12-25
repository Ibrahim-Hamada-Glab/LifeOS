import {
  CalendarDays,
  CircleCheckBig,
  FileText,
  FolderKanban,
  LayoutDashboard,
  MessageSquare,
  Repeat,
  Settings,
} from "lucide-react";

export const NAV_ITEMS = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/notes", label: "Notes", icon: FileText },
  { href: "/tasks", label: "Tasks", icon: CircleCheckBig },
  { href: "/calendar", label: "Calendar", icon: CalendarDays },
  { href: "/habits", label: "Habits & Journal", icon: Repeat },
  { href: "/projects", label: "Projects", icon: FolderKanban },
  { href: "/chat", label: "AI Chat", icon: MessageSquare },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;
