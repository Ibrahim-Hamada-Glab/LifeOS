import { describe, expect, it } from "vitest";
import { createBlock, createImageBlock, type EditorBlock, type InsertPoint } from "@/components/notes/blocks";
import { MIN_IMAGE_WIDTH, resizedWidth } from "@/components/notes/image-resize";
import { LEFT_NOTE_MESSAGE, NoteImageInserter } from "@/components/notes/note-image-inserter";
import { OpenNote } from "@/components/notes/open-note";

type Upload = { images: EditorBlock[]; error: string | null };

const pointIn = (block: EditorBlock, start: number, end = start): InsertPoint => ({
  blockId: block.id,
  text: block.text,
  start,
  end,
});

/** An open note, with uploads that finish when the test says so. */
function openNote(blocks: EditorBlock[]) {
  const note: { id: string | null; blocks: EditorBlock[] } = { id: "a", blocks };
  const finishers: ((result: Upload) => void)[] = [];
  const inserter = new NoteImageInserter(
    { id: () => note.id, blocks: () => note.blocks, change: (_noteId, next) => (note.blocks = next) },
    () => new Promise<Upload>((resolve) => finishers.push(resolve)),
  );
  return {
    note,
    add: (point: InsertPoint) => inserter.add("a", [], point),
    /** Finishes the nth upload with an image of that name. */
    finish: (n: number) =>
      finishers[n - 1]({ images: [createImageBlock(`/uploads/${n}.png`, String(n))], error: null }),
    fail: (n: number) => finishers[n - 1]({ images: [], error: "offline" }),
    texts: () => note.blocks.map((block) => block.text),
  };
}

describe("NoteImageInserter", () => {
  it.each<[string, string, number[], string[]]>([
    ["an empty block", "", [0, 0, 0], ["1", "2", "3", "last"]],
    ["the start of a block", "text", [0, 0, 0], ["1", "2", "3", "text", "last"]],
    ["the middle of a block", "text", [2, 2, 2], ["te", "1", "2", "3", "xt", "last"]],
    ["the end of a block", "text", [4, 4, 4], ["text", "1", "2", "3", "last"]],
    ["places going down", "text", [1, 2, 4], ["t", "1", "e", "2", "xt", "3", "last"]],
    ["places going up", "text", [4, 2, 0], ["3", "te", "2", "xt", "1", "last"]],
  ])("puts overlapping uploads where they were added: %s", async (_name, text, places, expected) => {
    const block = createBlock("paragraph", text);
    const { add, finish, texts } = openNote([block, createBlock("paragraph", "last")]);
    const done = places.map((place) => add(pointIn(block, place)));
    [3, 1, 2].forEach(finish);
    await Promise.all(done);
    expect(texts()).toEqual(expected);
  });

  it("keeps the place of an upload added after the text was edited", async () => {
    const block = createBlock("paragraph", "text");
    const { note, add, finish, texts } = openNote([block]);
    const first = add(pointIn(block, 2));
    const edited = { ...block, text: "longer text" };
    note.blocks = [edited];
    const second = add(pointIn(edited, 6));
    finish(1);
    finish(2);
    await Promise.all([first, second]);
    expect(texts()).toEqual(["longer", "2", " text", "1", ""]);
  });

  it("keeps the order of overlapping uploads in a code block, which is never split", async () => {
    const block = createBlock("code", "text");
    const { add, finish, texts } = openNote([block, createBlock("paragraph", "last")]);
    const done = [add(pointIn(block, 1)), add(pointIn(block, 2))];
    [2, 1].forEach(finish);
    await Promise.all(done);
    expect(texts()).toEqual(["text", "1", "2", "last"]);
  });

  it("changes nothing after the notes page was left", async () => {
    const block = createBlock("paragraph", "text");
    const { note, add, finish, texts } = openNote([block]);
    const done = add(pointIn(block, 4));
    note.id = null;
    finish(1);
    expect((await done).error).toBe(LEFT_NOTE_MESSAGE);
    expect(texts()).toEqual(["text"]);
  });

  it("does not add an image to another note, and says so", async () => {
    const block = createBlock("paragraph", "text");
    const { note, add, finish, texts } = openNote([block]);
    const done = add(pointIn(block, 4));
    Object.assign(note, { id: "b", blocks: [createBlock("paragraph", "other")] });
    finish(1);
    expect(await done).toEqual({ focusId: null, error: LEFT_NOTE_MESSAGE });
    expect(texts()).toEqual(["other"]);
  });

  it("adds the image at the end when the note was closed and opened again", async () => {
    const block = createBlock("paragraph", "text");
    const { note, add, finish, texts } = openNote([block]);
    const done = add(pointIn(block, 2));
    note.blocks = [createBlock("paragraph", "text"), createBlock("paragraph", "newer")];
    finish(1);
    expect((await done).error).toBeNull();
    expect(texts()).toEqual(["text", "newer", "1", ""]);
  });

  it("reports a failed upload after the note was left, and continues with the next one", async () => {
    const block = createBlock("paragraph", "text");
    const { note, add, finish, fail, texts } = openNote([block]);
    const failed = add(pointIn(block, 4));
    const next = add(pointIn(block, 4));
    note.id = "b";
    fail(1);
    expect(await failed).toEqual({ focusId: null, error: "offline" });
    note.id = "a";
    finish(2);
    await next;
    expect(texts()).toEqual(["text", "2", ""]);
  });
});

describe("OpenNote", () => {
  function setUp() {
    const state = { activeId: "a" as string | null, shown: [createBlock("paragraph", "a")] };
    const note = new OpenNote(() => state.activeId, state.shown, (blocks) => (state.shown = blocks));
    return { state, note };
  }

  it("shows edits of the open note, and ignores late ones from the note before it", () => {
    const { state, note } = setUp();
    const edited = [createBlock("paragraph", "a edited")];
    note.showEdit("a", edited);
    expect(state.shown).toBe(edited);

    const other = [createBlock("paragraph", "b")];
    state.activeId = "b";
    note.show(other);
    note.showEdit("a", [createBlock("paragraph", "a late")]);
    expect(state.shown).toBe(other);
    expect(note.blocks()).toBe(other);
  });

  it("belongs to no note after leaving the page, until it is entered again", () => {
    const { note } = setUp();
    const leave = note.enterPage();
    expect(note.id()).toBe("a");
    leave();
    expect(note.id()).toBeNull();
    // React runs effects twice in development
    note.enterPage();
    expect(note.id()).toBe("a");
  });
});

describe("resizedWidth", () => {
  it("grows away from the image in both text directions", () => {
    expect(resizedWidth(200, 50, 600, false)).toBe(250);
    expect(resizedWidth(200, 50, 600, true)).toBe(150);
    expect(resizedWidth(200, -50, 600, true)).toBe(250);
  });

  it("stays between the smallest width and the space available", () => {
    expect(resizedWidth(200, -500, 600, false)).toBe(MIN_IMAGE_WIDTH);
    expect(resizedWidth(200, 900, 600, false)).toBe(600);
  });
});
