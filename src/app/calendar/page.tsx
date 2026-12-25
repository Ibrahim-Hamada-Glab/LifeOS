import type { Metadata } from "next";
import { CalendarWorkspace } from "@/components/calendar/calendar-workspace";
import { todayLocal } from "@/lib/date";
import { listJournalEntries } from "@/services/journal";
import { listProjects } from "@/services/projects";
import { listTasks } from "@/services/tasks";

export const metadata: Metadata = { title: "Calendar" };

export default function CalendarPage() {
  const today = todayLocal();
  const tasks = listTasks();
  const journals = listJournalEntries();
  const projects = listProjects().map(({ id, title, color }) => ({ id, title, color }));

  return (
    <CalendarWorkspace
      today={today}
      initialTasks={tasks}
      initialJournals={journals}
      initialProjects={projects}
    />
  );
}
