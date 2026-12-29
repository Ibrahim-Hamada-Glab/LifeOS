import type { Metadata } from "next";
import { CalendarWorkspace, type CalendarJournalSummary } from "@/components/calendar/calendar-workspace";
import { extractJournalPreview } from "@/components/habits/journal-markdown";
import { getServerT } from "@/i18n/server";
import { addDays, addMonths, todayLocal } from "@/lib/date";
import { isGuest } from "@/lib/tenant";
import { withRequestTimeZone } from "@/lib/timezone";
import { listConnectedEvents } from "@/services/integrations/calendar-events";
import { listJournalEntries } from "@/services/journal";
import { listProjects } from "@/services/projects";
import { listTasks } from "@/services/tasks";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT("shell");
  return { title: t("nav.calendar") };
}

function initialMonthWindow(todayIso: string): { from: string; to: string } {
  const firstOfMonth = `${todayIso.slice(0, 7)}-01`;
  const lastOfMonth = addDays(addMonths(firstOfMonth, 1), -1);
  return {
    from: addDays(firstOfMonth, -7),
    to: addDays(lastOfMonth, 7),
  };
}

export default async function CalendarPage() {
  return withRequestTimeZone(async () => {
    const today = todayLocal();
    const { from, to } = initialMonthWindow(today);

    const [monthTasks, monthEntries, allProjects, events] = await Promise.all([
      listTasks({ dueFrom: from, dueTo: to }),
      listJournalEntries({ from, to }),
      listProjects(),
      isGuest().then((guest) => (guest ? null : listConnectedEvents(from, to))),
    ]);

    const tasks = monthTasks.map(
      ({ id, title, status, priority, dueDate, projectId, order }) => ({
        id,
        title,
        status,
        priority,
        dueDate,
        projectId,
        order,
      }),
    );

    const journals: CalendarJournalSummary[] = monthEntries.map((entry) => ({
      id: entry.id,
      date: entry.date,
      preview: extractJournalPreview(entry.content),
      mood: entry.mood,
    }));

    const projects = allProjects.map(({ id, title, color }) => ({ id, title, color }));

    return (
      <CalendarWorkspace
        today={today}
        initialEvents={events}
        initialRange={{ from, to }}
        initialTasks={tasks}
        initialJournals={journals}
        initialProjects={projects}
      />
    );
  });
}
