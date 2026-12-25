export type JournalSections = {
  focus: string;
  reflections: string;
  wins: string;
};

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
