import type { Metadata } from "next";
import { CalendarWorkspace, type CalendarJournalSummary } from "@/components/calendar/calendar-workspace";
import { extractJournalPreview } from "@/components/habits/journal-markdown";
import { getServerT } from "@/i18n/server";
import { addDays, toLocalDate, todayLocal } from "@/lib/date";
import { listJournalEntries } from "@/services/journal";
import { listProjects } from "@/services/projects";
import { listTasks } from "@/services/tasks";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT("shell");
  return { title: t("nav.calendar") };
}

function initialMonthWindow(todayIso: string): { from: string; to: string } {
  const [y, m] = todayIso.split("-").map(Number);
  const firstOfMonth = toLocalDate(new Date(y, m - 1, 1));
  const lastOfMonth = toLocalDate(new Date(y, m, 0));
  return {
    from: addDays(firstOfMonth, -7),
    to: addDays(lastOfMonth, 7),
  };
}

export default async function CalendarPage() {
  const today = todayLocal();
  const { from, to } = initialMonthWindow(today);

  const [monthTasks, monthEntries, allProjects] = await Promise.all([
    listTasks({ dueFrom: from, dueTo: to }),
    listJournalEntries({ from, to }),
    listProjects(),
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
      initialRange={{ from, to }}
      initialTasks={tasks}
      initialJournals={journals}
      initialProjects={projects}
    />
  );
}
