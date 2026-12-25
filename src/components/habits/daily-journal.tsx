"use client";

import { BookOpen, Check, ChevronLeft, ChevronRight, Loader2, Sparkles, Sun, Trophy } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useShell } from "@/components/shell/shell-context";
import { apiFetch } from "@/lib/client-api";
import { addDays } from "@/lib/date";
import { parseGuidedJournal, serializeGuidedJournal, type JournalSections } from "./journal-markdown";

export type JournalEntryItem = {
  id: string;
  date: string;
  content: string;
  mood: string | null;
  updatedAt: string;
};

const MOODS = [
  "😊 Great",
  "🙂 Good",
  "😐 Okay",
  "😔 Low",
  "😤 Stressed",
] as const;

type SaveState = "saved" | "saving" | "unsaved" | "error";

function formatDateHeading(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(new Date(y, m - 1, d));
}

function formatShortDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", weekday: "short" }).format(
    new Date(y, m - 1, d),
  );
}

export function DailyJournal({
  today,
  initialDate,
  entries,
  onEntrySaved,
}: {
  today: string;
  initialDate: string;
  entries: JournalEntryItem[];
  onEntrySaved: (entry: JournalEntryItem) => void;
}) {
  const { notify } = useShell();
  const dateInputId = useId();
  const focusId = useId();
  const reflectionsId = useId();
  const winsId = useId();

  const [selectedDate, setSelectedDate] = useState(initialDate);

  const entryMap = useMemo(() => new Map(entries.map((e) => [e.date, e])), [entries]);

  const initialEntry = entryMap.get(initialDate);
  const [sections, setSections] = useState<JournalSections>(() =>
    parseGuidedJournal(initialEntry?.content ?? ""),
  );
  const [mood, setMood] = useState<string | null>(initialEntry?.mood ?? null);
  const [saveState, setSaveState] = useState<SaveState>("saved");

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<{ date: string; content: string; mood: string | null } | null>(null);
  const activeDateRef = useRef(initialDate);

  const persistEntry = useCallback(
    async (payload: { date: string; content: string; mood: string | null }) => {
      setSaveState("saving");
      try {
        const saved = await apiFetch<JournalEntryItem>(`/api/journal/${payload.date}`, {
          method: "PUT",
          body: { content: payload.content, mood: payload.mood },
        });
        onEntrySaved(saved);
        if (activeDateRef.current === payload.date) {
          setSaveState("saved");
        }
      } catch (cause) {
        if (activeDateRef.current === payload.date) {
          setSaveState("error");
        }
        notify(cause instanceof Error ? cause.message : "Could not save journal entry.");
      }
    },
    [notify, onEntrySaved],
  );

  const flushPending = useCallback(async () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const pending = pendingRef.current;
    if (pending) {
      pendingRef.current = null;
      await persistEntry(pending);
    }
  }, [persistEntry]);

  const scheduleSave = useCallback(
    (date: string, nextSections: JournalSections, nextMood: string | null) => {
      const content = serializeGuidedJournal(nextSections);
      pendingRef.current = { date, content, mood: nextMood };
      setSaveState("unsaved");

      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        const current = pendingRef.current;
        if (!current) return;
        pendingRef.current = null;
        void persistEntry(current);
      }, 500);
    },
    [persistEntry],
  );

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const switchDate = useCallback(
    async (nextDate: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate) || nextDate === activeDateRef.current) return;
      await flushPending();
      activeDateRef.current = nextDate;
      setSelectedDate(nextDate);

      const existing = entryMap.get(nextDate);
      setSections(parseGuidedJournal(existing?.content ?? ""));
      setMood(existing?.mood ?? null);
      setSaveState("saved");

      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        url.searchParams.set("tab", "journal");
        url.searchParams.set("date", nextDate);
        window.history.replaceState(null, "", url.toString());
      }
    },
    [entryMap, flushPending],
  );

  function updateSection(key: keyof JournalSections, value: string) {
    const next = { ...sections, [key]: value };
    setSections(next);
    scheduleSave(selectedDate, next, mood);
  }

  function toggleMood(option: string) {
    const nextMood = mood === option ? null : option;
    setMood(nextMood);
    const content = serializeGuidedJournal(sections);
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    pendingRef.current = null;
    void persistEntry({ date: selectedDate, content, mood: nextMood });
  }

  const recentEntries = useMemo(
    () =>
      entries
        .filter((e) => e.content.trim().length > 0 || e.mood !== null)
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 14),
    [entries],
  );

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_270px]">
      {/* Guided Editor Card */}
      <section className="space-y-5 rounded-2xl border border-line bg-surface p-5 sm:p-6">
        {/* Date Bar & Save Indicator */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-accent-fg">
              <BookOpen className="size-3.5" aria-hidden="true" />
              <span>{selectedDate === today ? "Today's Journal" : "Daily Journal"}</span>
            </div>
            <h2 className="mt-1 text-xl font-semibold tracking-tight">{formatDateHeading(selectedDate)}</h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              role="status"
              aria-live="polite"
              className="inline-flex items-center gap-1.5 rounded-full bg-bg px-2.5 py-1 text-xs text-muted"
            >
              {saveState === "saving" && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}
              {saveState === "saved" && <Check className="size-3 text-emerald-500" aria-hidden="true" />}
              <span>
                {saveState === "saving"
                  ? "Saving..."
                  : saveState === "unsaved"
                    ? "Editing..."
                    : saveState === "error"
                      ? "Save failed"
                      : "Saved"}
              </span>
            </span>

            <div className="inline-flex items-center rounded-xl border border-line bg-bg p-0.5">
              <button
                type="button"
                onClick={() => void switchDate(addDays(selectedDate, -1))}
                aria-label="Previous day"
                className="grid size-8 place-items-center rounded-lg text-muted hover:bg-surface hover:text-fg"
              >
                <ChevronLeft className="size-4 rtl:-scale-x-100" aria-hidden="true" />
              </button>
              <label htmlFor={dateInputId} className="sr-only">
                Select journal date
              </label>
              <input
                id={dateInputId}
                type="date"
                value={selectedDate}
                onChange={(event) => void switchDate(event.target.value)}
                className="h-8 bg-transparent px-2 text-xs font-medium text-fg outline-none"
              />
              <button
                type="button"
                onClick={() => void switchDate(addDays(selectedDate, 1))}
                aria-label="Next day"
                className="grid size-8 place-items-center rounded-lg text-muted hover:bg-surface hover:text-fg"
              >
                <ChevronRight className="size-4 rtl:-scale-x-100" aria-hidden="true" />
              </button>
            </div>

            {selectedDate !== today && (
              <button
                type="button"
                onClick={() => void switchDate(today)}
                className="h-9 rounded-lg border border-line bg-bg px-3 text-xs font-medium hover:border-accent"
              >
                Today
              </button>
            )}
          </div>
        </div>

        {/* Mood Picker */}
        <div className="space-y-2">
          <p className="text-xs font-medium text-muted">How are you feeling?</p>
          <div className="flex flex-wrap gap-2">
            {MOODS.map((option) => {
              const active = mood === option;
              return (
                <button
                  key={option}
                  type="button"
                  onClick={() => toggleMood(option)}
                  aria-pressed={active}
                  className={`h-9 rounded-full border px-3.5 text-xs font-medium transition-colors ${
                    active
                      ? "border-accent bg-indigo-500/15 text-accent-fg"
                      : "border-line bg-bg text-muted hover:border-accent/50 hover:text-fg"
                  }`}
                >
                  {option}
                </button>
              );
            })}
          </div>
        </div>

        {/* Guided Section 1: Today's Focus */}
        <div className="space-y-2 rounded-xl border border-line bg-bg/50 p-4">
          <label htmlFor={focusId} className="flex items-center gap-2 text-sm font-semibold text-fg">
            <Sun className="size-4 text-amber-500" aria-hidden="true" />
            <span>Today&apos;s Focus</span>
          </label>
          <p className="text-xs text-muted">What are the 1–3 things that would make today a success?</p>
          <textarea
            id={focusId}
            rows={4}
            dir="auto"
            value={sections.focus}
            onChange={(event) => updateSection("focus", event.target.value)}
            onBlur={() => void flushPending()}
            placeholder="Write your main priorities and intentions for the day..."
            className="w-full rounded-lg border border-line bg-surface p-3 text-sm leading-relaxed text-fg outline-none placeholder:text-muted/60 focus:border-accent"
          />
        </div>

        {/* Guided Section 2: Reflections */}
        <div className="space-y-2 rounded-xl border border-line bg-bg/50 p-4">
          <label htmlFor={reflectionsId} className="flex items-center gap-2 text-sm font-semibold text-fg">
            <Sparkles className="size-4 text-accent-fg" aria-hidden="true" />
            <span>Reflections</span>
          </label>
          <p className="text-xs text-muted">Thoughts, lessons learned, challenges, or ideas on your mind.</p>
          <textarea
            id={reflectionsId}
            rows={5}
            dir="auto"
            value={sections.reflections}
            onChange={(event) => updateSection("reflections", event.target.value)}
            onBlur={() => void flushPending()}
            placeholder="Reflect freely on how the day went..."
            className="w-full rounded-lg border border-line bg-surface p-3 text-sm leading-relaxed text-fg outline-none placeholder:text-muted/60 focus:border-accent"
          />
        </div>

        {/* Guided Section 3: Wins & Gratitude */}
        <div className="space-y-2 rounded-xl border border-line bg-bg/50 p-4">
          <label htmlFor={winsId} className="flex items-center gap-2 text-sm font-semibold text-fg">
            <Trophy className="size-4 text-emerald-500" aria-hidden="true" />
            <span>Wins &amp; Gratitude</span>
          </label>
          <p className="text-xs text-muted">Celebrate small wins and note what you&apos;re grateful for.</p>
          <textarea
            id={winsId}
            rows={4}
            dir="auto"
            value={sections.wins}
            onChange={(event) => updateSection("wins", event.target.value)}
            onBlur={() => void flushPending()}
            placeholder="Three wins or things you appreciate today..."
            className="w-full rounded-lg border border-line bg-surface p-3 text-sm leading-relaxed text-fg outline-none placeholder:text-muted/60 focus:border-accent"
          />
        </div>
      </section>

      {/* Recent Journal Entries Sidebar */}
      <aside className="rounded-2xl border border-line bg-surface p-4">
        <h3 className="mb-3 text-xs font-semibold tracking-wide text-muted uppercase">
          Recent Entries ({recentEntries.length})
        </h3>
        {recentEntries.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted">
            Your saved journal entries will appear here as you write.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {recentEntries.map((entry) => {
              const active = entry.date === selectedDate;
              const preview = entry.content.replace(/^#{1,3}\s+.*$/gm, "").trim();
              return (
                <li key={entry.id}>
                  <button
                    type="button"
                    onClick={() => void switchDate(entry.date)}
                    aria-pressed={active}
                    className={`w-full rounded-xl border p-2.5 text-start transition-colors ${
                      active
                        ? "border-accent bg-indigo-500/10"
                        : "border-transparent bg-bg/60 hover:border-line"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs font-medium">
                      <span className={active ? "text-accent-fg" : "text-fg"}>
                        {formatShortDate(entry.date)}
                      </span>
                      {entry.mood && <span>{entry.mood.split(" ")[0]}</span>}
                    </div>
                    {preview && (
                      <p dir="auto" className="mt-1 line-clamp-2 text-[11px] text-muted">
                        {preview}
                      </p>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </aside>
    </div>
  );
}
