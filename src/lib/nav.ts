import {
  CalendarIcon,
  ChatIcon,
  DashboardIcon,
  HabitsIcon,
  InboxIcon,
  InsightsIcon,
  JournalIcon,
  LessonsIcon,
  NotesIcon,
  ProjectsIcon,
  TasksIcon,
} from "@/components/area-icons";
import { Settings } from "lucide-react";

const NAV_ITEMS = [
  { href: "/", labelKey: "nav.dashboard", icon: DashboardIcon },
  { href: "/inbox", labelKey: "nav.inbox", icon: InboxIcon },
  { href: "/notes", labelKey: "nav.notes", icon: NotesIcon },
  { href: "/lessons", labelKey: "nav.lessons", icon: LessonsIcon, ownerOnly: true },
  { href: "/tasks", labelKey: "nav.tasks", icon: TasksIcon },
  { href: "/calendar", labelKey: "nav.calendar", icon: CalendarIcon },
  { href: "/habits", labelKey: "nav.habits", icon: HabitsIcon },
  { href: "/projects", labelKey: "nav.projects", icon: ProjectsIcon },
  { href: "/insights", labelKey: "nav.insights", icon: InsightsIcon },
  { href: "/chat", labelKey: "nav.chat", icon: ChatIcon },
  { href: "/settings", labelKey: "nav.settings", icon: Settings },
] as const;

/** The sections this person can open. src/proxy.ts refuses guests on the owner's own sections. */
export const navItemsFor = (isGuest: boolean) => NAV_ITEMS.filter((item) => !(isGuest && "ownerOnly" in item));

export type Area = "today" | "tasks" | "habits" | "notes" | "lessons" | "journal";

const AREA_TABS = [
  { area: "today", href: "/", labelKey: "areas.today", icon: DashboardIcon },
  { area: "tasks", href: "/tasks", labelKey: "areas.tasks", icon: TasksIcon },
  { area: "habits", href: "/habits", labelKey: "areas.habits", icon: HabitsIcon },
  { area: "notes", href: "/notes", labelKey: "areas.notes", icon: NotesIcon },
  { area: "lessons", href: "/lessons", labelKey: "areas.lessons", icon: LessonsIcon, ownerOnly: true },
  { area: "journal", href: "/habits?tab=journal", labelKey: "areas.journal", icon: JournalIcon },
] as const satisfies readonly { area: Area; href: string; labelKey: string; icon: unknown; ownerOnly?: true }[];

/** The parts of life that get a tab. */
export const areaTabsFor = (isGuest: boolean) => AREA_TABS.filter((tab) => !(isGuest && "ownerOnly" in tab));

/** The pages without a tab. Settings has its own button. */
export const morePagesFor = (isGuest: boolean) => {
  const tabs = new Set<string>(AREA_TABS.map((tab) => tab.href));
  return navItemsFor(isGuest).filter(({ href }) => !tabs.has(href) && href !== "/settings");
};

/** The area a page belongs to, or null for a page without a tab. Habits and the journal share an address. */
export function areaOf(pathname: string, tab: string | null): Area | null {
  if (pathname === "/") return "today";
  if (pathname.startsWith("/habits")) return tab === "journal" ? "journal" : "habits";
  return AREA_TABS.find(({ href }) => href !== "/" && pathname.startsWith(href))?.area ?? null;
}
