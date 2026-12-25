export type NoteAutosavePatch = {
  title?: string;
  content?: string;
};

export type LoadableNote = {
  id: string;
  title: string;
  content: string;
};

/** Overlays any queued unsaved/failed title or content edits onto a loaded server note. */
export function overlayUnsavedNote<T extends LoadableNote>(full: T, unsaved: NoteAutosavePatch | null): T {
  if (!unsaved) return full;
  return {
    ...full,
    title: typeof unsaved.title === "string" ? unsaved.title : full.title,
    content: typeof unsaved.content === "string" ? unsaved.content : full.content,
  };
}
