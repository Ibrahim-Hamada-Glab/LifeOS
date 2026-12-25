import { describe, expect, it, vi } from "vitest";
import { isDateRangeCovered, mergeDateRanges } from "@/components/calendar/date-ranges";
import { extractJournalPreview, parseGuidedJournal, serializeGuidedJournal } from "@/components/habits/journal-markdown";
import { computeAllHabitStreaks, computeHabitStreaks } from "@/components/habits/streak";
import { AutosaveQueue, MAX_KEEPALIVE_BYTES, type KeySaveStatus } from "@/components/notes/autosave-queue";
import {
  blocksToMarkdown,
  computeNumberedIndices,
  createBlock,
  detectMarkdownShortcut,
  markdownToBlocks,
} from "@/components/notes/blocks";
import { ORDER_STEP, reorderKanbanColumn } from "@/components/tasks/kanban-order";

describe("Notes Markdown block round-trip", () => {
  it("preserves nested list indentation and shared numbered indexing", () => {
    const md = [
      "- parent",
      "  - child one",
      "    - grandchild",
      "1. first",
      "  1. nested one",
      "  2. nested two",
      "2. second",
    ].join("\n");
    const blocks = markdownToBlocks(md);
    expect(blocks.map((b) => ({ type: b.type, text: b.text, indent: b.indent }))).toEqual([
      { type: "bullet", text: "parent", indent: 0 },
      { type: "bullet", text: "child one", indent: 1 },
      { type: "bullet", text: "grandchild", indent: 2 },
      { type: "numbered", text: "first", indent: 0 },
      { type: "numbered", text: "nested one", indent: 1 },
      { type: "numbered", text: "nested two", indent: 1 },
      { type: "numbered", text: "second", indent: 0 },
    ]);
    const indices = computeNumberedIndices(blocks);
    expect(blocks.filter((b) => b.type === "numbered").map((b) => indices.get(b.id))).toEqual([1, 1, 2, 2]);
    expect(blocksToMarkdown(blocks)).toBe(md);
  });

  it("round-trips code blocks containing triple backticks using longer fences", () => {
    const codeText = "Example:\n```ts\nconst x = 1;\n```\ndone";
    const original = [createBlock("code", codeText, { language: "md" })];
    const serialized = blocksToMarkdown(original);
    expect(serialized.startsWith("````md\n")).toBe(true);
    const reparsed = markdownToBlocks(serialized);
    expect(reparsed).toHaveLength(1);
    expect(reparsed[0].type).toBe("code");
    expect(reparsed[0].language).toBe("md");
    expect(reparsed[0].text).toBe(codeText);
  });

  it("preserves multi-line list items with dashes, numbers, blank lines, and trailing empty markers", () => {
    const blocks = [
      createBlock("h1", "Title\nSubtitle"),
      createBlock("bullet", "Line one\n- literal dash\n1. literal num\n\nafter blank"),
      createBlock("bullet", ""),
      createBlock("numbered", ""),
      createBlock("checklist", "", { checked: false }),
      createBlock("h2", ""),
    ];
    const md = blocksToMarkdown(blocks);
    const reparsed = markdownToBlocks(md);
    expect(reparsed.map((b) => ({ type: b.type, text: b.text }))).toEqual([
      { type: "h1", text: "Title Subtitle" },
      { type: "bullet", text: "Line one\n- literal dash\n1. literal num\n\nafter blank" },
      { type: "bullet", text: "" },
      { type: "numbered", text: "" },
      { type: "checklist", text: "" },
      { type: "h2", text: "" },
    ]);
  });

  it("detects inline Markdown prefix shortcuts", () => {
    expect(detectMarkdownShortcut("## Hello")).toEqual({ type: "h2", remainder: "Hello" });
    expect(detectMarkdownShortcut("[x] Done")).toEqual({ type: "checklist", remainder: "Done", checked: true });
    expect(detectMarkdownShortcut("- milk")).toEqual({ type: "bullet", remainder: "milk" });
    expect(detectMarkdownShortcut("---")).toEqual({ type: "divider", remainder: "" });
  });
});

describe("Habit streaks", () => {
  it("computes current and best streaks and ignores future dates", () => {
    const today = "2026-12-25";
    const logs = [
      { habitId: "h1", date: "2026-12-01", completed: true },
      { habitId: "h1", date: "2026-12-02", completed: true },
      { habitId: "h1", date: "2026-12-03", completed: true },
      { habitId: "h1", date: "2026-12-04", completed: true },
      { habitId: "h1", date: "2026-12-23", completed: true },
      { habitId: "h1", date: "2026-12-24", completed: true },
      // Future entries must NOT count
      { habitId: "h1", date: "2026-12-26", completed: true },
      { habitId: "h1", date: "2026-12-27", completed: true },
      { habitId: "h1", date: "2026-12-28", completed: true },
      { habitId: "h2", date: "2026-12-25", completed: true },
      { habitId: "h2", date: "2026-12-24", completed: false },
    ];

    expect(computeHabitStreaks(logs, "h1", today)).toEqual({
      current: 2,
      best: 4,
      totalCompleted: 6,
      completedToday: false,
    });

    const all = computeAllHabitStreaks(logs, ["h1", "h2", "h3"], today);
    expect(all.get("h1")).toEqual({ current: 2, best: 4, totalCompleted: 6, completedToday: false });
    expect(all.get("h2")).toEqual({ current: 1, best: 1, totalCompleted: 1, completedToday: true });
    expect(all.get("h3")).toEqual({ current: 0, best: 0, totalCompleted: 0, completedToday: false });
  });
});

describe("Guided Daily Journal markdown and preview", () => {
  it("round-trips structured sections, preserves preamble, and extracts plain preview", () => {
    const sections = {
      focus: "Ship Phase 2\nReview tests",
      reflections: "Clean architecture pays off.",
      wins: "All checks green!",
    };
    const md = serializeGuidedJournal(sections);
    expect(parseGuidedJournal(md)).toEqual(sections);
    expect(extractJournalPreview(md)).toBe("Ship Phase 2 Review tests Clean architecture pays off. All checks green!");

    const legacy = "Freeform note written externally\n\n## Wins & Gratitude\nFinished early";
    expect(parseGuidedJournal(legacy)).toEqual({
      focus: "",
      reflections: "Freeform note written externally",
      wins: "Finished early",
    });
  });
});

describe("Kanban column reordering", () => {
  it("places filtered drops accurately in the unfiltered column using a single PATCH", () => {
    const tasks = [
      { id: "A", status: "todo" as const, order: 1024 },
      { id: "B", status: "todo" as const, order: 2048 },
      { id: "C", status: "todo" as const, order: 3072 },
      { id: "D", status: "todo" as const, order: 4096 },
    ];

    const { nextTasks, patches } = reorderKanbanColumn(tasks, "D", "todo", "C");
    const sortedIds = [...nextTasks].sort((a, b) => a.order - b.order).map((t) => t.id);
    expect(sortedIds).toEqual(["A", "B", "D", "C"]);
    expect(patches).toHaveLength(1);
    expect(patches[0]).toEqual({ id: "D", status: "todo", order: 2560 });
  });

  it("rebalances cleanly when adjacent order integers collide", () => {
    const tasks = [
      { id: "A", status: "todo" as const, order: 1 },
      { id: "B", status: "todo" as const, order: 2 },
      { id: "C", status: "todo" as const, order: 3 },
    ];

    const { nextTasks, patches } = reorderKanbanColumn(tasks, "C", "todo", "B");
    const sorted = [...nextTasks].sort((a, b) => a.order - b.order);
    expect(sorted.map((t) => t.id)).toEqual(["A", "C", "B"]);
    expect(sorted.map((t) => t.order)).toEqual([ORDER_STEP, ORDER_STEP * 2, ORDER_STEP * 3]);
    expect(patches.length).toBe(3);
  });

  it("moves a card across columns with a single PATCH", () => {
    const tasks = [
      { id: "A", status: "todo" as const, order: 1024 },
      { id: "B", status: "in_progress" as const, order: 1024 },
    ];
    const { nextTasks, patches } = reorderKanbanColumn(tasks, "A", "in_progress", null);
    expect(patches).toEqual([{ id: "A", status: "in_progress", order: 2048 }]);
    expect(nextTasks.find((t) => t.id === "A")).toEqual({ id: "A", status: "in_progress", order: 2048 });
  });
});

describe("Calendar date range interval merging", () => {
  it("never marks an unfetched gap between disjoint months as loaded", () => {
    const dec = { from: "2026-11-24", to: "2027-01-07" };
    const feb = { from: "2027-01-31", to: "2027-03-07" };
    const jan = { from: "2026-12-27", to: "2027-02-06" };

    // Fast navigation skipped Jan -> Dec and Feb remain disjoint
    const afterFeb = mergeDateRanges([dec], feb);
    expect(afterFeb).toEqual([dec, feb]);
    expect(isDateRangeCovered(afterFeb, { from: "2027-01-01", to: "2027-01-31" })).toBe(false);
    expect(isDateRangeCovered(afterFeb, feb)).toBe(true);

    // Fetching Jan afterwards merges all three into one contiguous interval
    const afterJan = mergeDateRanges(afterFeb, jan);
    expect(afterJan).toEqual([{ from: "2026-11-24", to: "2027-03-07" }]);
    expect(isDateRangeCovered(afterJan, { from: "2027-01-01", to: "2027-01-31" })).toBe(true);
  });

  it("merges directly adjacent intervals (day N and day N+1)", () => {
    const merged = mergeDateRanges([{ from: "2026-01-01", to: "2026-01-10" }], {
      from: "2026-01-11",
      to: "2026-01-20",
    });
    expect(merged).toEqual([{ from: "2026-01-01", to: "2026-01-20" }]);
  });
});

describe("Per-key AutosaveQueue", () => {
  it("isolates failures across keys and preserves retryable payloads", async () => {
    const saved: Array<{ key: string; body: Record<string, string> }> = [];
    const statuses: Array<{ key: string; status: KeySaveStatus }> = [];
    let rejectA!: (err: Error) => void;
    let attemptA = 0;

    const queue = new AutosaveQueue<Record<string, string>, Record<string, string>>({
      delayMs: 500,
      merge: (a, b) => ({ ...a, ...b }),
      estimateBytes: (p) => JSON.stringify(p).length,
      send: (key, payload) => {
        if (key === "note-A") {
          attemptA += 1;
          if (attemptA === 1) {
            return new Promise((_, reject) => {
              rejectA = reject;
            });
          }
        }
        return Promise.resolve(payload);
      },
      onSaved: (key, result) => saved.push({ key, body: result }),
      onStatusChange: (key, status) => statuses.push({ key, status }),
    });

    // Start flushing A (stays in flight), then schedule B
    queue.schedule("note-A", { content: "A v1" });
    const flushA = queue.flush("note-A");
    queue.schedule("note-B", { content: "B v1" });

    // A fails while B is pending; A's failure must NOT touch B
    rejectA(new Error("Network down"));
    expect(await flushA).toBe(false);
    expect(queue.getStatus("note-A")).toBe("error");
    expect(queue.getStatus("note-B")).toBe("unsaved");

    // Flushing B succeeds independently without losing A's failed payload
    expect(await queue.flush("note-B")).toBe(true);
    expect(saved).toEqual([{ key: "note-B", body: { content: "B v1" } }]);
    expect(queue.getStatus("note-A")).toBe("error");

    // Retrying A succeeds and preserves A's original failed payload merged with any new edit
    queue.schedule("note-A", { title: "Title A" });
    expect(await queue.flush("note-A")).toBe(true);
    expect(saved[1]).toEqual({ key: "note-A", body: { content: "A v1", title: "Title A" } });
    expect(queue.getStatus("note-A")).toBe("saved");
    expect(statuses.some((s) => s.key === "note-A" && s.status === "error")).toBe(true);
  });

  it("only enables keepalive when payload fits within MAX_KEEPALIVE_BYTES", async () => {
    const seenKeepalive: boolean[] = [];
    const send = vi.fn(async (_key: string, payload: string, opts: { keepalive: boolean }) => {
      seenKeepalive.push(opts.keepalive);
      return payload;
    });

    const queue = new AutosaveQueue<string, string>({
      delayMs: 500,
      merge: (_a, b) => b,
      estimateBytes: (p) => p.length,
      send,
    });

    queue.schedule("small", "short text");
    queue.schedule("huge", "x".repeat(MAX_KEEPALIVE_BYTES + 10));
    expect(await queue.flushAll({ keepalive: true })).toBe(true);
    expect(seenKeepalive).toEqual([true, false]);
  });

  it("discards pending saves cleanly when an item is deleted", async () => {
    const send = vi.fn(async (_key: string, payload: string) => payload);
    const queue = new AutosaveQueue<string, string>({
      delayMs: 500,
      merge: (_a, b) => b,
      estimateBytes: (p) => p.length,
      send,
    });
    queue.schedule("deleted-note", "unsaved text");
    queue.discard("deleted-note");
    expect(await queue.flushAll()).toBe(true);
    expect(send).not.toHaveBeenCalled();
  });
});
