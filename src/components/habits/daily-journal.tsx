"use client";

import { BookOpen, Check, ChevronLeft, ChevronRight, Loader2, RotateCcw, Sparkles, Sun, Trophy } from "lucide-react";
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

export type JournalSummaryItem = {
  id: string;
  date: string;
  preview: string;
  mood: string | null;
  updatedAt: string;
};

const MOODS = ["😊 Great", "🙂 Good", "😐 Okay", "😔 Low", "😤 Stressed"] as const;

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

export function extractJournalPreview(content: string): string {
  return content.replace(/^#{1,3}\s+.*$/gm, "").replace(/\s+/g, " ").trim().slice(0, 180);
}

function sendKeepaliveJournalPut(payload: { date: string; content: string; mood: string | null }) {
  try {
    void fetch(`/api/journal/${payload.date}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: payload.content, mood: payload.mood }),
      keepalive: true,
    });
  } catch {
    // Best-effort flush during page unload
  }
}

export function DailyJournal({
  today,
  initialDate,
  initialActiveEntry,
  recentEntries,
  onEntrySaved,
}: {
  today: string;
  initialDate: string;
  initialActiveEntry: JournalEntryItem | null;
  recentEntries: JournalSummaryItem[];
  onEntrySaved: (entry: JournalEntryItem) => void;
}) {
  const { notify } = useShell();
  const dateInputId = useId();
  const focusId = useId();
  const reflectionsId = useId();
  const winsId = useId();

  const [selectedDate, setSelectedDate] = useState(initialDate);
  const [loadingDate, setLoadingDate] = useState(false);

  // Cache full entries by date as they are loaded or saved
  const fullCacheRef = useRef<Map<string, JournalEntryItem | null>>(
    new Map([[initialDate, initialActiveEntry]]),
  );

  const [sections, setSections] = useState<JournalSections>(() =>
    parseGuidedJournal(initialActiveEntry?.content ?? ""),
  );
  const [mood, setMood] = useState<string | null>(initialActiveEntry?.mood ?? null);
  const [saveState, setSaveState] = useState<SaveState>("saved");

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<{ date: string; content: string; mood: string | null } | null>(null);
  const activeDateRef = useRef(initialDate);
  const switchSeqRef = useRef(0);

  const persistEntry = useCallback(
    async (payload: { date: string; content: string; mood: string | null }): Promise<boolean> => {
      if (activeDateRef.current === payload.date) {
        setSaveState("saving");
      }
      try {
        const saved = await apiFetch<JournalEntryItem>(`/api/journal/${payload.date}`, {
          method: "PUT",
          body: { content: payload.content, mood: payload.mood },
        });
        fullCacheRef.current.set(saved.date, saved);
        onEntrySaved(saved);
        if (activeDateRef.current === payload.date) {
          setSaveState(pendingRef.current?.date === payload.date ? "unsaved" : "saved");
        }
        return true;
      } catch (cause) {
        // Restore failed payload unless newer edits for the same date already superseded it
        if (!pendingRef.current || pendingRef.current.date !== payload.date) {
          pendingRef.current = payload;
        }
        if (activeDateRef.current === payload.date) {
          setSaveState("error");
        }
        notify(cause instanceof Error ? cause.message : "Could not save journal entry.");
        return false;
      }
    },
    [notify, onEntrySaved],
  );

  const flushPending = useCallback(async (): Promise<boolean> => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const pending = pendingRef.current;
    if (!pending) return true;
    pendingRef.current = null;
    return persistEntry(pending);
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

  // Flush unsaved journal text with keepalive on unmount, pagehide, or tab hide
  useEffect(() => {
    const flushBestEffort = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      const pending = pendingRef.current;
      if (pending) {
        pendingRef.current = null;
        sendKeepaliveJournalPut(pending);
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") flushBestEffort();
    };

    window.addEventListener("pagehide", flushBestEffort);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("pagehide", flushBestEffort);
      document.removeEventListener("visibilitychange", handleVisibility);
      flushBestEffort();
    };
  }, []);

  const switchDate = useCallback(
    async (nextDate: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate) || nextDate === activeDateRef.current) return;
      const seq = (switchSeqRef.current += 1);

      const flushed = await flushPending();
      if (!flushed || seq !== switchSeqRef.current) return;

      let loaded: JournalEntryItem | null = null;
      if (fullCacheRef.current.has(nextDate)) {
        loaded = fullCacheRef.current.get(nextDate) ?? null;
      } else {
        setLoadingDate(true);
        try {
          const response = await fetch(`/api/journal/${nextDate}`);
          if (response.status === 404) {
            loaded = null;
          } else if (!response.ok) {
            const failure = await response.json().catch(() => null);
            throw new Error(failure?.error ?? `Could not load journal (${response.status})`);
          } else {
            loaded = await response.json();
          }
          fullCacheRef.current.set(nextDate, loaded);
        } catch (cause) {
          if (seq === switchSeqRef.current) {
            notify(cause instanceof Error ? cause.message : "Could not load journal entry.");
            setLoadingDate(false);
          }
          return;
        } finally {
          if (seq === switchSeqRef.current) setLoadingDate(false);
        }
      }

      if (seq !== switchSeqRef.current) return;
      activeDateRef.current = nextDate;
      setSelectedDate(nextDate);
      setSections(parseGuidedJournal(loaded?.content ?? ""));
      setMood(loaded?.mood ?? null);
      setSaveState("saved");

      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        url.searchParams.set("tab", "journal");
        url.searchParams.set("date", nextDate);
        window.history.replaceState(null, "", url.toString());
      }
    },
    [flushPending, notify],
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

  const visibleRecentEntries = useMemo(
    () =>
      recentEntries
        .filter((e) => e.preview.length > 0 || e.mood !== null)
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 14),
    [recentEntries],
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
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ${
                saveState === "error"
                  ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                  : "bg-bg text-muted"
              }`}
            >
              {(saveState === "saving" || loadingDate) && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}
              {saveState === "saved" && !loadingDate && <Check className="size-3 text-emerald-500" aria-hidden="true" />}
              <span>
                {loadingDate
                  ? "Loading..."
                  : saveState === "saving"
                    ? "Saving..."
                    : saveState === "unsaved"
                      ? "Editing..."
                      : saveState === "error"
                        ? "Save failed"
                        : "Saved"}
              </span>
              {saveState === "error" && (
                <button
                  type="button"
                  onClick={() => void flushPending()}
                  className="ms-1 inline-flex items-center gap-0.5 font-semibold underline hover:no-underline"
                >
                  <RotateCcw className="size-3" aria-hidden="true" />
                  <span>Retry</span>
                </button>
              )}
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
          Recent Entries ({visibleRecentEntries.length})
        </h3>
        {visibleRecentEntries.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted">
            Your saved journal entries will appear here as you write.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {visibleRecentEntries.map((entry) => {
              const active = entry.date === selectedDate;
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
                    {entry.preview && (
                      <p dir="auto" className="mt-1 line-clamp-2 text-[11px] text-muted">
                        {entry.preview}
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
