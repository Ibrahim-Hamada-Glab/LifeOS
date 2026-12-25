export type NoteAutosavePatch = {
  title?: string;
  content?: string;
};

export type NoteMetadataFields = {
  icon: string | null;
  isFavorite: boolean;
  projectId: string | null;
  parentId: string | null;
  tags: string[];
};

export type NoteMetadataField = keyof NoteMetadataFields;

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

/**
 * Whether the server has a version of the open note that was written elsewhere, such as by the AI chat.
 * Unsaved edits win, because replacing them would lose what the user is typing.
 */
export function isChangedElsewhere(
  serverUpdatedAt: string,
  shownUpdatedAt: string | null,
  unsaved: NoteAutosavePatch | null,
): boolean {
  return unsaved === null && (shownUpdatedAt === null || serverUpdatedAt > shownUpdatedAt);
}

/**
 * Text in a save response that is not on screen, because it was written elsewhere before the save.
 * Fields with unsaved edits are left out. Pass the content on screen after `normalize`, too.
 */
export function textChangedElsewhere(
  saved: LoadableNote,
  shown: { title: string; content: string },
  unsaved: NoteAutosavePatch | null,
  normalize: (content: string) => string,
): NoteAutosavePatch {
  const changed: NoteAutosavePatch = {};
  if (unsaved?.title === undefined && saved.title !== shown.title) changed.title = saved.title;
  if (unsaved?.content === undefined && normalize(saved.content) !== shown.content) changed.content = saved.content;
  return changed;
}

/**
 * Applies only the patched metadata field and `updatedAt` to a sidebar summary row,
 * preserving any optimistically edited `title` that has not yet finished debouncing.
 */
export function applyMetadataSummaryPatch<T extends NoteMetadataFields & { updatedAt: string }>(
  summary: T,
  field: NoteMetadataField,
  value: NoteMetadataFields[NoteMetadataField],
  updatedAt: string,
): T {
  return {
    ...summary,
    [field]: value,
    updatedAt,
  };
}

type FieldState<V> = {
  seq: number;
  inFlight: number;
  committed: V;
};

type NoteMetaSlot = {
  chain: Promise<void>;
  generation: number;
  fields: Partial<{ [K in NoteMetadataField]: FieldState<NoteMetadataFields[K]> }>;
};

export type MetadataUpdaterOptions<R> = {
  send: (pageId: string, patch: Partial<NoteMetadataFields>) => Promise<R>;
  onSuccess?: <K extends NoteMetadataField>(
    pageId: string,
    field: K,
    value: NoteMetadataFields[K],
    result: R,
  ) => void;
  onRollback?: <K extends NoteMetadataField>(
    pageId: string,
    field: K,
    committedValue: NoteMetadataFields[K],
    error: unknown,
  ) => void;
};

/**
 * Serializes discrete note metadata PATCHes per note in strict FIFO order and tracks each field's
 * sequence number and last server-confirmed (`committed`) value so:
 * - Overlapping edits never arrive out of order.
 * - A stale failure never rolls back a newer edit to the same field.
 * - Consecutive failures roll back to the true server-confirmed value, never an unsaved intermediate value.
 */
export class MetadataUpdater<R> {
  private slots = new Map<string, NoteMetaSlot>();
  private opts: MetadataUpdaterOptions<R>;

  constructor(opts: MetadataUpdaterOptions<R>) {
    this.opts = opts;
  }

  private getSlot(pageId: string): NoteMetaSlot {
    let slot = this.slots.get(pageId);
    if (!slot) {
      slot = { chain: Promise.resolve(), generation: 0, fields: {} };
      this.slots.set(pageId, slot);
    }
    return slot;
  }

  /** Seeds or refreshes server-confirmed metadata baselines when a note loads (without overwriting in-flight fields). */
  syncCommitted(pageId: string, values: NoteMetadataFields) {
    const slot = this.getSlot(pageId);
    const keys: NoteMetadataField[] = ["icon", "isFavorite", "projectId", "parentId", "tags"];
    for (const key of keys) {
      const existing = slot.fields[key];
      if (!existing) {
        slot.fields[key] = { seq: 0, inFlight: 0, committed: values[key] } as never;
      } else if (existing.inFlight === 0) {
        existing.committed = values[key] as never;
      }
    }
  }

  /** Whether a metadata edit of this note is still being saved. */
  isSaving(pageId: string): boolean {
    return Object.values(this.slots.get(pageId)?.fields ?? {}).some((field) => field.inFlight > 0);
  }

  /** Cancels tracking for a deleted note so any in-flight response/error is ignored. */
  discard(pageId: string) {
    const slot = this.slots.get(pageId);
    if (!slot) return;
    slot.generation += 1;
    slot.fields = {};
  }

  /** Enqueues a single-field metadata update on `pageId` behind any in-flight metadata PATCH for `pageId`. */
  update<K extends NoteMetadataField>(
    pageId: string,
    field: K,
    nextValue: NoteMetadataFields[K],
    baselineValue: NoteMetadataFields[K],
  ): Promise<boolean> {
    const slot = this.getSlot(pageId);
    let fieldState = slot.fields[field] as FieldState<NoteMetadataFields[K]> | undefined;
    if (!fieldState) {
      fieldState = { seq: 0, inFlight: 0, committed: baselineValue };
      slot.fields[field] = fieldState as never;
    }

    const mySeq = (fieldState.seq += 1);
    fieldState.inFlight += 1;
    const myGen = slot.generation;

    const run = slot.chain.then(async (): Promise<boolean> => {
      try {
        if (slot.generation !== myGen) return false;
        const result = await this.opts.send(pageId, { [field]: nextValue } as Partial<NoteMetadataFields>);
        if (slot.generation !== myGen) return false;
        fieldState.committed = nextValue;
        this.opts.onSuccess?.(pageId, field, nextValue, result);
        return true;
      } catch (error) {
        if (slot.generation !== myGen) return false;
        // Only roll back if no newer edit to this field superseded this request
        if (fieldState.seq === mySeq) {
          this.opts.onRollback?.(pageId, field, fieldState.committed, error);
        }
        return false;
      } finally {
        if (slot.generation === myGen) {
          fieldState.inFlight = Math.max(0, fieldState.inFlight - 1);
        }
      }
    });

    slot.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}
