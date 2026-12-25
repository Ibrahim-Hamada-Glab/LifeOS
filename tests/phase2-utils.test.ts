import { describe, expect, it } from "vitest";
import { parseGuidedJournal, serializeGuidedJournal } from "@/components/habits/journal-markdown";
import { computeAllHabitStreaks, computeHabitStreaks } from "@/components/habits/streak";
import { blocksToMarkdown, createBlock, detectMarkdownShortcut, markdownToBlocks } from "@/components/notes/blocks";
import { ORDER_STEP, reorderKanbanColumn } from "@/components/tasks/kanban-order";

describe("Notes Markdown block round-trip", () => {
  it("preserves nested list indentation and numbering", () => {
    const md = ["- parent", "  - child one", "    - grandchild", "1. first", "  1. nested one", "  2. nested two", "2. second"].join(
      "\n",
    );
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

  it("preserves multi-line list items and trailing empty markers", () => {
    const blocks = [
      createBlock("h1", "Title\nSubtitle"),
      createBlock("bullet", "Line one\nLine two"),
      createBlock("bullet", ""),
      createBlock("numbered", ""),
      createBlock("checklist", "", { checked: false }),
      createBlock("h2", ""),
    ];
    const md = blocksToMarkdown(blocks);
    const reparsed = markdownToBlocks(md);
    expect(reparsed.map((b) => ({ type: b.type, text: b.text }))).toEqual([
      { type: "h1", text: "Title Subtitle" },
      { type: "bullet", text: "Line one\nLine two" },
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
      // Historical 4-day streak
      { habitId: "h1", date: "2026-12-01", completed: true },
      { habitId: "h1", date: "2026-12-02", completed: true },
      { habitId: "h1", date: "2026-12-03", completed: true },
      { habitId: "h1", date: "2026-12-04", completed: true },
      // Current 2-day streak ending yesterday
      { habitId: "h1", date: "2026-12-23", completed: true },
      { habitId: "h1", date: "2026-12-24", completed: true },
      // Future entries must NOT count
      { habitId: "h1", date: "2026-12-26", completed: true },
      { habitId: "h1", date: "2026-12-27", completed: true },
      { habitId: "h1", date: "2026-12-28", completed: true },
      { habitId: "h1", date: "2026-12-29", completed: true },
      { habitId: "h1", date: "2026-12-30", completed: true },
      // Second habit completed today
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

describe("Guided Daily Journal markdown", () => {
  it("round-trips structured sections and preserves unstructured preamble", () => {
    const sections = {
      focus: "Ship Phase 2\nReview tests",
      reflections: "Clean architecture pays off.",
      wins: "All checks green!",
    };
    const md = serializeGuidedJournal(sections);
    expect(parseGuidedJournal(md)).toEqual(sections);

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

    // Filter shows only [C, D]; dragging D above C passes beforeTaskId = "C"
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

    // Insert C between A (order 1) and B (order 2) -> collision triggers rebalance with ORDER_STEP spacing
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
