import type { EditorBlock } from "./blocks";

/**
 * The blocks on screen and the note they belong to, readable at any moment, also between two renders.
 * Work that finishes late uses it to avoid mixing two notes.
 */
export class OpenNote {
  private onPage = true;

  constructor(
    private readonly activeId: () => string | null,
    private current: EditorBlock[],
    private readonly render: (blocks: EditorBlock[]) => void,
  ) {}

  /** For an effect: the notes page is open until the returned function runs. */
  enterPage(): () => void {
    this.onPage = true;
    return () => {
      this.onPage = false;
    };
  }

  /** Null after leaving the page. Its blocks are old then, and saving them could overwrite newer edits. */
  id(): string | null {
    return this.onPage ? this.activeId() : null;
  }

  blocks(): EditorBlock[] {
    return this.current;
  }

  show(blocks: EditorBlock[]) {
    this.current = blocks;
    this.render(blocks);
  }

  /** Shows an edit, unless it comes late from a note that was just left. */
  showEdit(noteId: string | null, blocks: EditorBlock[]) {
    if (this.activeId() === noteId) this.show(blocks);
  }
}
