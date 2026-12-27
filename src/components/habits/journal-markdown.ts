import { reconcileDateOnTodayChange } from "@/lib/date";

export type JournalSections = {
  focus: string;
  reflections: string;
  wins: string;
};

export type JournalPayload = {
  content: string;
  mood: string | null;
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Overlays any queued unsaved/failed payload onto a loaded or empty journal entry. */
export function overlayUnsavedJournal(
  loaded: { content: string; mood: string | null } | null,
  unsaved: JournalPayload | null,
): JournalPayload {
  if (unsaved) return unsaved;
  return { content: loaded?.content ?? "", mood: loaded?.mood ?? null };
}

/**
 * Resolves whether an incoming URL `?date=` parameter should switch the active DailyJournal date.
 * Returns `null` when the Journal tab is hidden (preventing hidden URL rewrites) or unchanged/invalid.
 */
export function resolveJournalDateSync(
  isActive: boolean,
  urlDate: string | null,
  currentDate: string,
): string | null {
  if (!isActive || !urlDate || !ISO_DATE_RE.test(urlDate)) return null;
  return urlDate !== currentDate ? urlDate : null;
}

export type JournalSwitchTracker = {
  /** Currently committed date shown in the editor. */
  activeDate: string;
  /** Target date of an in-flight switchDate call, or null when idle. */
  pendingDate: string | null;
  /** Monotonic sequence counter invalidating stale in-flight switches. */
  seq: number;
};

export function createJournalSwitchTracker(initialDate: string): JournalSwitchTracker {
  return { activeDate: initialDate, pendingDate: null, seq: 0 };
}

/**
 * Starts a journal date switch, or cancels an in-flight switch back to `activeDate`.
 */
export function beginJournalDateSwitch(
  tracker: JournalSwitchTracker,
  nextDate: string,
): { action: "ignore" } | { action: "cancel" } | { action: "fetch"; seq: number } {
  if (!ISO_DATE_RE.test(nextDate)) return { action: "ignore" };
  if (nextDate === tracker.activeDate) {
    if (tracker.pendingDate === null) return { action: "ignore" };
    tracker.seq += 1;
    tracker.pendingDate = null;
    return { action: "cancel" };
  }
  if (nextDate === tracker.pendingDate) return { action: "ignore" };
  tracker.seq += 1;
  tracker.pendingDate = nextDate;
  return { action: "fetch", seq: tracker.seq };
}

/** Commits a completed switch only when `seq` is still the latest request. */
export function commitJournalDateSwitch(tracker: JournalSwitchTracker, seq: number, nextDate: string): boolean {
  if (seq !== tracker.seq) return false;
  tracker.activeDate = nextDate;
  tracker.pendingDate = null;
  return true;
}

/** Releases `pendingDate` when a switch finishes, fails, or aborts, only if `seq` is still current. */
export function finishJournalDateSwitch(tracker: JournalSwitchTracker, seq: number): void {
  if (seq === tracker.seq) tracker.pendingDate = null;
}

/**
 * Resolves whether an SSR `initialDate` rollover (e.g. from TimezoneSync) should switch the editor.
 * Skips when an explicit `?date=` URL param is set, unsaved edits exist on the active or previous date,
 * or the user is already viewing or switching to a different date.
 */
export function resolveJournalInitialDateSync(
  tracker: JournalSwitchTracker,
  prevInitial: string,
  nextInitial: string,
  urlDate: string | null,
  hasUnsaved: (date: string) => boolean,
): string | null {
  if (prevInitial === nextInitial || !ISO_DATE_RE.test(nextInitial)) return null;
  if (urlDate || hasUnsaved(prevInitial) || hasUnsaved(tracker.activeDate)) return null;
  const effectiveDate = tracker.pendingDate ?? tracker.activeDate;
  const target = reconcileDateOnTodayChange(effectiveDate, prevInitial, nextInitial);
  return target === effectiveDate ? null : target;
}

const FOCUS_HEADING = "## Today's Focus";
const REFLECTIONS_HEADING = "## Reflections";
const WINS_HEADING = "## Wins & Gratitude";

/** Strips Markdown headings/whitespace to produce a compact plain-text preview (safe in Server & Client components). */
export function extractJournalPreview(content: string): string {
  return content.replace(/^#{1,3}\s+.*$/gm, "").replace(/\s+/g, " ").trim().slice(0, 180);
}

/** Parses guided Markdown journal content into its three structured sections. */
export function parseGuidedJournal(content: string): JournalSections {
  const normalized = content.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return { focus: "", reflections: "", wins: "" };
  }

  const lines = normalized.split("\n");
  let current: keyof JournalSections | null = null;
  const buckets: Record<keyof JournalSections, string[]> = {
    focus: [],
    reflections: [],
    wins: [],
  };
  const preamble: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim().toLowerCase();
    if (/^#{1,3}\s+today'?s focus\s*$/.test(trimmed)) {
      current = "focus";
      continue;
    }
    if (/^#{1,3}\s+reflections?\s*$/.test(trimmed)) {
      current = "reflections";
      continue;
    }
    if (/^#{1,3}\s+(wins\s*(&|\/|and)\s*gratitude|wins|gratitude)\s*$/.test(trimmed)) {
      current = "wins";
      continue;
    }
    if (current) {
      buckets[current].push(line);
    } else {
      preamble.push(line);
    }
  }

  if (preamble.length > 0) {
    const preText = preamble.join("\n").trim();
    if (preText) {
      buckets.reflections = buckets.reflections.length > 0 ? [preText, "", ...buckets.reflections] : [preText];
    }
  }

  return {
    focus: buckets.focus.join("\n").trim(),
    reflections: buckets.reflections.join("\n").trim(),
    wins: buckets.wins.join("\n").trim(),
  };
}

/** Serializes guided journal sections back to clean Markdown for SQLite storage. */
export function serializeGuidedJournal(sections: JournalSections): string {
  const focus = sections.focus.trim();
  const reflections = sections.reflections.trim();
  const wins = sections.wins.trim();

  if (!focus && !reflections && !wins) return "";

  const parts: string[] = [];
  if (focus) parts.push(`${FOCUS_HEADING}\n${focus}`);
  if (reflections) parts.push(`${REFLECTIONS_HEADING}\n${reflections}`);
  if (wins) parts.push(`${WINS_HEADING}\n${wins}`);
  return parts.join("\n\n");
}

/** Dates whose cached entry is older than the server's, because it was changed elsewhere. Unsaved edits win. */
export function findOutdatedDates(
  serverEntries: readonly { date: string; updatedAt: string }[],
  cache: ReadonlyMap<string, { updatedAt: string } | null>,
  hasUnsaved: (date: string) => boolean,
): string[] {
  const outdated = serverEntries.filter(
    ({ date, updatedAt }) => cache.has(date) && updatedAt > (cache.get(date)?.updatedAt ?? "") && !hasUnsaved(date),
  );
  return [...new Set(outdated.map((entry) => entry.date))];
}
