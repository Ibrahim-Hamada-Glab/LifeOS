import type { Metadata } from "next";
import { HabitsWorkspace } from "@/components/habits/habits-workspace";
import { todayLocal } from "@/lib/date";
import { listHabitLogs, listHabits } from "@/services/habits";
import { listJournalEntries } from "@/services/journal";

export const metadata: Metadata = { title: "Habits & Journal" };

type HabitsPageProps = {
  searchParams: Promise<{ tab?: string; date?: string }>;
};

export default async function HabitsPage({ searchParams }: HabitsPageProps) {
  const params = await searchParams;
  const today = todayLocal();
  const initialTab = params.tab === "journal" ? "journal" : "habits";
  const initialDate = params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : today;

  const habits = listHabits();
  const logs = listHabitLogs();
  const journals = listJournalEntries();

  return (
    <HabitsWorkspace
      today={today}
      initialTab={initialTab}
      initialJournalDate={initialDate}
      initialHabits={habits}
      initialLogs={logs}
      initialJournals={journals}
    />
  );
}
