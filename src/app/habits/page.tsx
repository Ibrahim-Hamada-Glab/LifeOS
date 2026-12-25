import type { Metadata } from "next";
import { extractJournalPreview, type JournalEntryItem, type JournalSummaryItem } from "@/components/habits/daily-journal";
import { HabitsWorkspace } from "@/components/habits/habits-workspace";
import { todayLocal } from "@/lib/date";
import { NotFoundError } from "@/services/errors";
import { listHabitLogs, listHabits } from "@/services/habits";
import { getJournalEntry, listJournalEntries } from "@/services/journal";

export const metadata: Metadata = { title: "Habits & Journal" };

const RECENT_JOURNAL_LIMIT = 30;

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

  // Load only the active date's full journal entry + compact previews for the recent sidebar
  let initialActiveJournal: JournalEntryItem | null = null;
  try {
    initialActiveJournal = getJournalEntry(initialDate);
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
  }

  const initialRecentJournals: JournalSummaryItem[] = listJournalEntries()
    .slice(0, RECENT_JOURNAL_LIMIT)
    .map((entry) => ({
      id: entry.id,
      date: entry.date,
      mood: entry.mood,
      preview: extractJournalPreview(entry.content),
      updatedAt: entry.updatedAt,
    }));

  return (
    <HabitsWorkspace
      today={today}
      initialTab={initialTab}
      initialJournalDate={initialDate}
      initialHabits={habits}
      initialLogs={logs}
      initialActiveJournal={initialActiveJournal}
      initialRecentJournals={initialRecentJournals}
    />
  );
}
