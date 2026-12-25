import type { EditorBlock, InsertPoint } from "./blocks";

/**
 * Inserts uploaded images in the order they were added, whichever upload finishes first.
 * One queue belongs to one open note. Closing it stops late uploads from changing another note.
 */
export class ImageInsertQueue {
  private closed = false;
  private last: Promise<unknown> = Promise.resolve();
  private waiting: InsertPoint[] = [];

  constructor(private readonly insert: (point: InsertPoint, images: EditorBlock[]) => void) {}

  close() {
    this.closed = true;
  }

  /** Resolves to false when the images were dropped because the note was closed. */
  add(upload: Promise<EditorBlock[]>, at: InsertPoint): Promise<boolean> {
    const point = { ...at };
    this.waiting.push(point);
    const previous = this.last;
    const work = this.finish(previous, upload, point);
    this.last = work.catch(() => undefined);
    return work;
  }

  private async finish(previous: Promise<unknown>, upload: Promise<EditorBlock[]>, point: InsertPoint) {
    const [images] = await Promise.all([upload, previous]).finally(() => {
      this.waiting = this.waiting.filter((other) => other !== point);
    });
    if (images.length === 0) return true;
    if (this.closed) return false;

    this.insert(point, images);
    // The insert can split or replace the block, so images still waiting for it go below these ones
    for (const other of this.waiting) {
      if (other.blockId === point.blockId) other.blockId = images[images.length - 1].id;
    }
    return true;
  }
}
