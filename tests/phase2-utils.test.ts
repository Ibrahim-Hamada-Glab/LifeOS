import { describe, expect, it, vi } from "vitest";
import { isDateRangeCovered, mergeDateRanges } from "@/components/calendar/date-ranges";
import {
  extractJournalPreview,
  findOutdatedDates,
  overlayUnsavedJournal,
  parseGuidedJournal,
  resolveJournalDateSync,
  serializeGuidedJournal,
} from "@/components/habits/journal-markdown";
import { computeAllHabitStreaks, computeHabitStreaks } from "@/components/habits/streak";
import { AutosaveQueue, MAX_KEEPALIVE_BYTES, type KeySaveStatus } from "@/components/notes/autosave-queue";
import {
  blocksToMarkdown,
  computeNumberedIndices,
  createBlock,
  createImageBlock,
  detectMarkdownShortcut,
  insertImages,
  markdownToBlocks,
} from "@/components/notes/blocks";
import {
  applyMetadataSummaryPatch,
  textChangedElsewhere,
  MetadataUpdater,
  overlayUnsavedNote,
} from "@/components/notes/note-overlay";
import { ORDER_STEP, reorderKanbanColumn } from "@/components/tasks/kanban-order";

describe("Note images", () => {
  const image = () => createImageBlock("/uploads/a.png", "shot");
  const summary = (blocks: { type: string; text: string }[]) => blocks.map((b) => `${b.type}:${b.text}`);

  it("round-trips an image, its width and the text around it", () => {
    const md = "before\n\n![shot|320](/uploads/a.png)\n\n![](/uploads/b.webp)\n\nafter";
    const blocks = markdownToBlocks(md);
    expect(blocks[1]).toMatchObject({ type: "image", text: "shot", src: "/uploads/a.png", width: 320 });
    expect(blocksToMarkdown(blocks)).toBe(md);
    expect(summary(markdownToBlocks("before\n![shot](/uploads/a.png)"))).toEqual(["paragraph:before", "image:shot"]);
  });

  it("does not load images from other websites", () => {
    for (const src of ["https://evil.example/a.png", "//evil.example/a.png", "/uploads/../api/backup"]) {
      expect(markdownToBlocks(`![x](${src})`)[0].type).toBe("paragraph");
    }
  });

  it("keeps descriptions that contain Markdown characters valid", () => {
    const md = blocksToMarkdown([createImageBlock("/uploads/a.png", "my [shot]|400\nx")]);
    expect(markdownToBlocks(md)[0]).toMatchObject({ type: "image", text: "my shot 400 x" });
    expect(markdownToBlocks(md)[0].width).toBeUndefined();
  });

  it("splits the text at the caret and replaces the selection", () => {
    const block = createBlock("bullet", "one two three", { indent: 1 });
    const result = insertImages([block], { blockId: block.id, text: block.text, start: 4, end: 8 }, [image()]);
    expect(summary(result.blocks)).toEqual(["bullet:one ", "image:shot", "bullet:three"]);
    expect(result.blocks[2]).toMatchObject({ indent: 1, id: result.focusId });
  });

  it("replaces an empty paragraph and leaves a line to write on", () => {
    const block = createBlock();
    const result = insertImages([block], { blockId: block.id, text: "", start: 0, end: 0 }, [image()]);
    expect(summary(result.blocks)).toEqual(["image:shot", "paragraph:"]);
  });

  it("does not split text that changed during the upload, or code", () => {
    const next = createBlock("paragraph", "next");
    for (const block of [createBlock("paragraph", "edited"), createBlock("code", "text")]) {
      const result = insertImages([block, next], { blockId: block.id, text: "text", start: 1, end: 1 }, [image()]);
      expect(summary(result.blocks)).toEqual([`${block.type}:${block.text}`, "image:shot", "paragraph:next"]);
    }
  });

  it("adds images at the end when their block was deleted", () => {
    const result = insertImages([createBlock("paragraph", "a")], { blockId: "gone", text: "", start: 0, end: 0 }, [image()]);
    expect(summary(result.blocks)).toEqual(["paragraph:a", "image:shot", "paragraph:"]);
  });
});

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

  it("preserves trailing backslashes in list items without swallowing nested children", () => {
    const blocks = [
      createBlock("bullet", "C:\\Temp\\", { indent: 0 }),
      createBlock("bullet", "child", { indent: 1 }),
      createBlock("bullet", "C:\\Path\\\n- literal dash\n\nafter", { indent: 0 }),
    ];
    const md = blocksToMarkdown(blocks);
    const reparsed = markdownToBlocks(md);
    expect(reparsed.map((b) => ({ type: b.type, text: b.text, indent: b.indent }))).toEqual([
      { type: "bullet", text: "C:\\Temp\\", indent: 0 },
      { type: "bullet", text: "child", indent: 1 },
      { type: "bullet", text: "C:\\Path\\\n- literal dash\n\nafter", indent: 0 },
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

  it("forwards forceRefresh on teardown flushes", async () => {
    const seen: Array<{ keepalive: boolean; forceRefresh?: boolean }> = [];
    const queue = new AutosaveQueue<string, string>({
      delayMs: 500,
      merge: (_a, b) => b,
      estimateBytes: (p) => p.length,
      send: (_key, payload, opts) => {
        seen.push(opts);
        return Promise.resolve(payload);
      },
    });

    queue.schedule("k", "draft");
    expect(await queue.flushAll({ forceRefresh: true })).toBe(true);
    expect(seen).toEqual([{ keepalive: false, forceRefresh: true }]);
  });

  it("waits for follow-up edits made during an in-flight save before flush() resolves", async () => {
    let resolveP0!: (v: string) => void;
    let rejectP1!: (e: Error) => void;
    let calls = 0;

    const queue = new AutosaveQueue<string, string>({
      delayMs: 500,
      merge: (_a, b) => b,
      estimateBytes: (p) => p.length,
      send: () => {
        calls += 1;
        if (calls === 1) return new Promise((resolve) => { resolveP0 = resolve; });
        return new Promise((_, reject) => { rejectP1 = reject; });
      },
    });

    queue.schedule("k", "P0");
    const firstFlush = queue.flush("k");
    // New edit arrives while P0 is in flight, followed by a second flush (e.g. selectPage)
    queue.schedule("k", "P1");
    expect(queue.getUnsaved("k")).toBe("P1");
    const secondFlush = queue.flush("k");

    resolveP0("P0");
    // Give microtasks a turn so P1 starts; secondFlush must still be waiting on P1
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toBe(2);

    rejectP1(new Error("P1 failed"));
    expect(await firstFlush).toBe(false);
    expect(await secondFlush).toBe(false);
    expect(queue.getStatus("k")).toBe("error");
    expect(queue.getUnsaved("k")).toBe("P1");
  });

  it("dispatches pending edits synchronously with keepalive on pagehide even while a save is in flight", async () => {
    const dispatches: Array<{ payload: Record<string, string>; keepalive: boolean }> = [];
    let resolveP0!: (v: Record<string, string>) => void;

    const queue = new AutosaveQueue<Record<string, string>, Record<string, string>>({
      delayMs: 500,
      merge: (a, b) => ({ ...a, ...b }),
      estimateBytes: (p) => JSON.stringify(p).length,
      send: (_key, payload, opts) => {
        dispatches.push({ payload, keepalive: opts.keepalive });
        if (dispatches.length === 1) {
          return new Promise((resolve) => { resolveP0 = resolve; });
        }
        return Promise.resolve(payload);
      },
    });

    queue.schedule("n1", { title: "New Title" });
    void queue.flush("n1");
    queue.schedule("n1", { content: "Latest paragraph" });

    // pagehide triggers keepalive flush without waiting for P0 to finish
    const pagehideFlush = queue.flushAll({ keepalive: true });
    expect(dispatches).toHaveLength(2);
    expect(dispatches[1]).toEqual({
      payload: { title: "New Title", content: "Latest paragraph" },
      keepalive: true,
    });
    expect(await pagehideFlush).toBe(true);
    resolveP0({ title: "New Title" });
    expect(queue.getUnsaved("n1")).toBeNull();
  });

  it("re-dispatches an already-in-flight non-keepalive payload with keepalive on pagehide when pending is empty", async () => {
    const dispatches: Array<{ payload: string; keepalive: boolean }> = [];
    let resolveFirst!: (v: string) => void;

    const queue = new AutosaveQueue<string, string>({
      delayMs: 500,
      merge: (_a, b) => b,
      estimateBytes: (p) => p.length,
      send: (_key, payload, opts) => {
        dispatches.push({ payload, keepalive: opts.keepalive });
        if (dispatches.length === 1) {
          return new Promise((resolve) => { resolveFirst = resolve; });
        }
        return Promise.resolve(payload);
      },
    });

    queue.schedule("n2", "latest body");
    void queue.flush("n2"); // non-keepalive fetch now in flight, pending is null
    expect(dispatches).toEqual([{ payload: "latest body", keepalive: false }]);

    // pagehide fires while normal fetch is still in flight -> re-sends with keepalive: true
    expect(await queue.flushAll({ keepalive: true })).toBe(true);
    expect(dispatches).toEqual([
      { payload: "latest body", keepalive: false },
      { payload: "latest body", keepalive: true },
    ]);
    resolveFirst("latest body");
  });

  it("discards pending and in-flight saves cleanly when an item is deleted", async () => {
    let rejectInFlight!: (e: Error) => void;
    const onError = vi.fn();
    const send = vi.fn(
      () =>
        new Promise<string>((_, reject) => {
          rejectInFlight = reject;
        }),
    );
    const queue = new AutosaveQueue<string, string>({
      delayMs: 500,
      merge: (_a, b) => b,
      estimateBytes: (p) => p.length,
      send,
      onError,
    });
    queue.schedule("deleted-note", "unsaved text");
    const inflight = queue.flush("deleted-note");
    queue.discard("deleted-note");
    rejectInFlight(new Error("404 Not Found"));
    await inflight;
    expect(onError).not.toHaveBeenCalled();
    expect(queue.getUnsaved("deleted-note")).toBeNull();
    expect(queue.getStatus("deleted-note")).toBe("saved");
  });
});

describe("Unsaved overlay and journal URL sync helpers", () => {
  it("overlays queued unsaved note edits without mutating server metadata", () => {
    const serverNote = { id: "p1", title: "Old title", content: "Old body", isFavorite: true };
    expect(overlayUnsavedNote(serverNote, null)).toBe(serverNote);
    expect(overlayUnsavedNote(serverNote, { content: "Unsaved body" })).toEqual({
      id: "p1",
      title: "Old title",
      content: "Unsaved body",
      isFavorite: true,
    });
    expect(overlayUnsavedNote(serverNote, { title: "New title", content: "New body" })).toEqual({
      id: "p1",
      title: "New title",
      content: "New body",
      isFavorite: true,
    });
  });

  it("overlays queued unsaved journal payload over cached or missing entries", () => {
    expect(overlayUnsavedJournal(null, null)).toEqual({ content: "", mood: null });
    expect(overlayUnsavedJournal({ content: "Server", mood: "🙂 Good" }, null)).toEqual({
      content: "Server",
      mood: "🙂 Good",
    });
    expect(
      overlayUnsavedJournal({ content: "Server", mood: "🙂 Good" }, { content: "Unsaved", mood: "😊 Great" }),
    ).toEqual({
      content: "Unsaved",
      mood: "😊 Great",
    });
  });

  it("syncs journal date from URL only when the Journal tab is active and the date changed", () => {
    // Active Journal tab navigating from Dec 20 back to Today (Dec 25)
    expect(resolveJournalDateSync(true, "2026-12-25", "2026-12-20")).toBe("2026-12-25");
    // Already viewing target date
    expect(resolveJournalDateSync(true, "2026-12-25", "2026-12-25")).toBeNull();
    // Hidden Journal tab (Habits tab active) must NOT switch or rewrite URL
    expect(resolveJournalDateSync(false, "2026-12-25", "2026-12-20")).toBeNull();
    // Missing or invalid date parameter
    expect(resolveJournalDateSync(true, null, "2026-12-20")).toBeNull();
    expect(resolveJournalDateSync(true, "not-a-date", "2026-12-20")).toBeNull();
  });
});

describe("Serialized MetadataUpdater and summary patching", () => {
  it("executes overlapping metadata updates strictly in FIFO order", async () => {
    const order: string[] = [];
    let releaseFirst!: () => void;

    const updater = new MetadataUpdater<{ ok: true }>({
      send: async (_pageId, patch) => {
        const label = JSON.stringify(patch);
        order.push(`start:${label}`);
        if (order.length === 1) {
          await new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
        }
        order.push(`end:${label}`);
        return { ok: true };
      },
    });

    const p1 = updater.update("p1", "tags", ["a"], []);
    const p2 = updater.update("p1", "tags", ["a", "b"], ["a"]);

    // Wait a microtask: second request must NOT start while first is still running
    await Promise.resolve();
    expect(order).toEqual(['start:{"tags":["a"]}']);

    releaseFirst();
    expect(await Promise.all([p1, p2])).toEqual([true, true]);
    expect(order).toEqual([
      'start:{"tags":["a"]}',
      'end:{"tags":["a"]}',
      'start:{"tags":["a","b"]}',
      'end:{"tags":["a","b"]}',
    ]);
  });

  it("never rolls back a newer superseded edit on earlier failure, and reverts double failures to server baseline", async () => {
    const rollbacks: Array<{ field: string; committed: unknown }> = [];
    let attempt = 0;

    const updater = new MetadataUpdater<{ ok: true }>({
      send: async (_pageId, patch) => {
        attempt += 1;
        // First case: B fails, C succeeds
        if (attempt === 1) throw new Error("B failed");
        if (attempt === 2) return { ok: true };
        // Second case: both D and E fail
        throw new Error(`failed ${JSON.stringify(patch)}`);
      },
      onRollback: (_pageId, field, committed) => {
        rollbacks.push({ field, committed });
      },
    });

    // Server starts at icon "A". User quickly clicks B then C. B fails, C succeeds -> NO rollback!
    const rB = updater.update("p1", "icon", "B", "A");
    const rC = updater.update("p1", "icon", "C", "B");
    expect(await Promise.all([rB, rC])).toEqual([false, true]);
    expect(rollbacks).toEqual([]);

    // Server is now confirmed at "C". User clicks D then E; both fail -> single rollback to true baseline "C", never "D"
    const rD = updater.update("p1", "icon", "D", "C");
    const rE = updater.update("p1", "icon", "E", "D");
    expect(await Promise.all([rD, rE])).toEqual([false, false]);
    expect(rollbacks).toEqual([{ field: "icon", committed: "C" }]);
  });

  it("ignores responses and errors after discard() for a deleted note", async () => {
    const onRollback = vi.fn();
    let rejectPatch!: (e: Error) => void;
    const updater = new MetadataUpdater<{ ok: true }>({
      send: () => new Promise((_, reject) => { rejectPatch = reject; }),
      onRollback,
    });
    const req = updater.update("p1", "isFavorite", true, false);
    // Let the queued FIFO step enter send() so it is actively in flight
    await Promise.resolve();
    updater.discard("p1");
    rejectPatch(new Error("404"));
    expect(await req).toBe(false);
    expect(onRollback).not.toHaveBeenCalled();
  });

  it("patches only the updated metadata field in sidebar summary, preserving an edited title", () => {
    const summary = {
      id: "p1",
      title: "Locally typed newer title",
      icon: "📝",
      isFavorite: false,
      projectId: null,
      parentId: null,
      tags: ["work"],
      updatedAt: "2026-12-25T10:00:00Z",
    };
    const next = applyMetadataSummaryPatch(summary, "isFavorite", true, "2026-12-25T10:01:00Z");
    expect(next.title).toBe("Locally typed newer title");
    expect(next.isFavorite).toBe(true);
    expect(next.updatedAt).toBe("2026-12-25T10:01:00Z");
  });
});

describe("text written elsewhere", () => {
  const shown = { title: "Old", content: "old", updatedAt: "1" };
  const server = { id: "n", title: "New", content: "new", updatedAt: "2" };
  const normalize = (content: string) => blocksToMarkdown(markdownToBlocks(content));

  it("takes newer text, but not fields the user is editing", () => {
    expect(textChangedElsewhere(server, shown, null, normalize)).toEqual({ title: "New", content: "new" });
    expect(textChangedElsewhere(server, shown, { content: "typing" }, normalize)).toEqual({ title: "New" });
    expect(textChangedElsewhere(server, shown, { title: "typing" }, normalize)).toEqual({ content: "new" });
    expect(textChangedElsewhere(server, { ...shown, title: "" }, null, normalize)).toEqual({ content: "new" });
  });

  it("ignores a save response that is older than the text on screen", () => {
    expect(textChangedElsewhere({ ...server, updatedAt: "0" }, shown, null, normalize)).toBeNull();
  });

  it("does not take an empty block on screen for a change", () => {
    const withEmptyBlock = { ...shown, title: "New", content: "a\n\n\n\nb" };
    expect(textChangedElsewhere({ ...server, content: "a\n\nb" }, withEmptyBlock, null, normalize)).toEqual({});
  });

  it("takes metadata changed elsewhere, except a field whose edit is on its way", async () => {
    const old = { icon: null, isFavorite: false, projectId: null, parentId: null, tags: ["a"] };
    let fail = () => {};
    const rolledBack: unknown[] = [];
    const updater = new MetadataUpdater<void>({
      send: () => new Promise<void>((_, reject) => (fail = () => reject(new Error("offline")))),
      onRollback: (_id, field, value) => rolledBack.push([field, value]),
    });
    updater.syncCommitted("n", old);
    expect(updater.takeServerValues("n", { ...old, tags: ["a"] })).toEqual({});

    const update = updater.update("n", "icon", "mine", null);
    await Promise.resolve();
    expect(updater.takeServerValues("n", { ...old, icon: "ai", tags: ["a", "b"] })).toEqual({ tags: ["a", "b"] });
    fail();
    await update;
    expect(rolledBack).toEqual([["icon", "ai"]]);
  });

  it("shows a metadata edit still on its way when its note is opened again", async () => {
    const old = { icon: null, isFavorite: false, projectId: null, parentId: null, tags: ["a"] };
    let finish = () => {};
    const updater = new MetadataUpdater<void>({ send: () => new Promise<void>((resolve) => (finish = resolve)) });
    updater.syncCommitted("n", old);
    const update = updater.update("n", "tags", ["a", "x"], old.tags);
    expect(updater.overlayPending("n", old)).toEqual({ ...old, tags: ["a", "x"] });
    await Promise.resolve();
    finish();
    await update;
    expect(updater.overlayPending("n", old)).toEqual(old);
  });

  it("finds cached journal entries that the server has a newer version of", () => {
    const cache = new Map([
      ["2026-01-01", { updatedAt: "1" }],
      ["2026-01-02", null],
      ["2026-01-03", { updatedAt: "2" }],
      ["2026-01-04", { updatedAt: "1" }],
    ]);
    const dates = ["2026-01-01", "2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04", "2026-01-05"];
    const server = dates.map((date) => ({ date, updatedAt: "2" }));
    expect(findOutdatedDates(server, cache, (date) => date === "2026-01-04")).toEqual(["2026-01-01", "2026-01-02"]);
  });
});
