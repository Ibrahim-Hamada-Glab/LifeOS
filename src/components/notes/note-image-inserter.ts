import { insertImages, type EditorBlock, type InsertPoint } from "./blocks";
import type { uploadImages } from "./image-upload";

export const LEFT_NOTE_MESSAGE = "The image was not added, because you left the note during the upload.";

/** The open note, always read at the moment images are inserted. */
type NoteAccess = {
  id: () => string | null;
  blocks: () => EditorBlock[];
  change: (noteId: string, blocks: EditorBlock[]) => void;
};

/**
 * Uploads images and inserts them in the order they were added, whichever upload finishes first.
 * It outlives the editor, which is replaced while another note loads.
 */
export class NoteImageInserter {
  private last: Promise<unknown> = Promise.resolve();
  private waiting: { point: InsertPoint }[] = [];

  constructor(
    private readonly note: NoteAccess,
    private readonly upload: typeof uploadImages,
  ) {}

  /** Resolves to the block to continue writing in, if images were inserted, and to any error to show. */
  add(noteId: string, files: File[], point: InsertPoint): Promise<{ focusId: string | null; error: string | null }> {
    const entry = { point };
    this.waiting.push(entry);
    const work = this.finish(noteId, this.upload(files), this.last, entry);
    this.last = work;
    return work;
  }

  /** Never rejects, because `upload` reports its failures as a message. */
  private async finish(
    noteId: string,
    upload: ReturnType<typeof uploadImages>,
    previous: Promise<unknown>,
    entry: { point: InsertPoint },
  ) {
    const [{ images, error }] = await Promise.all([upload, previous]);
    this.waiting = this.waiting.filter((other) => other !== entry);
    if (images.length === 0) return { focusId: null, error };
    if (this.note.id() !== noteId) return { focusId: null, error: LEFT_NOTE_MESSAGE };

    const { blocks, focusId, movePoint } = insertImages(this.note.blocks(), entry.point, images);
    this.note.change(noteId, blocks);
    for (const other of this.waiting) other.point = movePoint(other.point);
    return { focusId, error };
  }
}
