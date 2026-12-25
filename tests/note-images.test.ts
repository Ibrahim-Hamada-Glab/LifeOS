import { describe, expect, it, vi } from "vitest";
import { createBlock, createImageBlock, insertImages, type EditorBlock, type InsertPoint } from "@/components/notes/blocks";
import { ImageInsertQueue } from "@/components/notes/image-insert-queue";
import { MIN_IMAGE_WIDTH, resizedWidth } from "@/components/notes/image-resize";

const image = (name: string) => createImageBlock(`/uploads/${name}.png`, name);
const pointIn = (block: EditorBlock, at: number): InsertPoint => ({ blockId: block.id, text: block.text, start: at, end: at });

function pendingUpload() {
  let resolve!: (images: EditorBlock[]) => void;
  const promise = new Promise<EditorBlock[]>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** A note that changes the way the editor changes it. */
function openNote(blocks: EditorBlock[]) {
  const note = { blocks };
  const queue = new ImageInsertQueue((point, images) => {
    note.blocks = insertImages(note.blocks, point, images).blocks;
  });
  return { queue, texts: () => note.blocks.map((block) => block.text) };
}

describe("ImageInsertQueue", () => {
  it.each([
    ["an empty block", "", 0, ["1", "2", "3", "last"]],
    ["the start of a block", "text", 0, ["1", "2", "3", "text", "last"]],
    ["the middle of a block", "text", 2, ["te", "1", "2", "3", "xt", "last"]],
    ["the end of a block", "text", 4, ["text", "1", "2", "3", "last"]],
  ])("keeps overlapping uploads together and in order at %s", async (_name, text, at, expected) => {
    const block = createBlock("paragraph", text);
    const { queue, texts } = openNote([block, createBlock("paragraph", "last")]);
    const first = pendingUpload();
    const second = pendingUpload();
    const done = [
      queue.add(first.promise, pointIn(block, at)),
      queue.add(second.promise, pointIn(block, at)),
      queue.add(Promise.resolve([image("3")]), pointIn(block, at)),
    ];
    second.resolve([image("2")]);
    first.resolve([image("1")]);
    expect(await Promise.all(done)).toEqual([true, true, true]);
    expect(texts()).toEqual(expected);
  });

  it("drops an upload that finishes after the note was closed", async () => {
    const insert = vi.fn();
    const queue = new ImageInsertQueue(insert);
    const upload = pendingUpload();
    const done = queue.add(upload.promise, pointIn(createBlock(), 0));
    queue.close();
    upload.resolve([image("1")]);
    expect(await done).toBe(false);
    expect(insert).not.toHaveBeenCalled();
  });

  it("continues after an upload that fails", async () => {
    const block = createBlock("paragraph", "text");
    const { queue, texts } = openNote([block]);
    const failed = queue.add(Promise.reject(new Error("offline")), pointIn(block, 4));
    const next = queue.add(Promise.resolve([image("2")]), pointIn(block, 4));
    await expect(failed).rejects.toThrow("offline");
    expect(await next).toBe(true);
    expect(texts()).toEqual(["text", "2", ""]);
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
