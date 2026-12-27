import type { Metadata } from "next";
import { Suspense } from "react";
import type { JournalEntryItem, JournalSummaryItem } from "@/components/habits/daily-journal";
import { HabitsWorkspace } from "@/components/habits/habits-workspace";
import { extractJournalPreview } from "@/components/habits/journal-markdown";
import { getServerT } from "@/i18n/server";
import { addDays, todayLocal } from "@/lib/date";
import { withRequestTimeZone } from "@/lib/timezone";
import { NotFoundError } from "@/services/errors";
import { listHabitLogs, listHabits } from "@/services/habits";
import { getJournalEntry, listJournalEntries } from "@/services/journal";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT("shell");
  return { title: t("nav.habits") };
}

const RECENT_JOURNAL_DAYS = 90;
const RECENT_JOURNAL_LIMIT = 30;

type HabitsPageProps = {
  searchParams: Promise<{ tab?: string; date?: string }>;
};

export default async function HabitsPage({ searchParams }: HabitsPageProps) {
  return withRequestTimeZone(async () => {
    const params = await searchParams;
    const today = todayLocal();
    const initialTab = params.tab === "journal" ? "journal" : "habits";
    const initialDate = params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date) ? params.date : today;

    // Load the active date's full entry + a SQL-bounded 90-day window of previews in one parallel batch
    const activeJournalPromise: Promise<JournalEntryItem | null> = getJournalEntry(initialDate).catch((error) => {
      if (error instanceof NotFoundError) return null;
      throw error;
    });
    const [habits, logs, initialActiveJournal, recentJournalEntries] = await Promise.all([
      listHabits(),
      listHabitLogs(),
      activeJournalPromise,
      listJournalEntries({ from: addDays(today, -RECENT_JOURNAL_DAYS), to: today }),
    ]);
    const initialRecentJournals: JournalSummaryItem[] = recentJournalEntries
      .slice(0, RECENT_JOURNAL_LIMIT)
      .map((entry) => ({
        id: entry.id,
        date: entry.date,
        mood: entry.mood,
        preview: extractJournalPreview(entry.content),
        updatedAt: entry.updatedAt,
      }));

    return (
      <Suspense fallback={null}>
        <HabitsWorkspace
          today={today}
          initialTab={initialTab}
          initialJournalDate={initialDate}
          initialHabits={habits}
          initialLogs={logs}
          initialActiveJournal={initialActiveJournal}
          initialRecentJournals={initialRecentJournals}
        />
      </Suspense>
    );
  });
}
