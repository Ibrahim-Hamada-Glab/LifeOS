"use client";

import {
  Check,
  FilePlus,
  FolderKanban,
  FolderTree,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Plus,
  RotateCcw,
  Smile,
  Tag as TagIcon,
  Trash2,
  X,
} from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { apiRequest, registerTag } from "@/components/dashboard/ui-utils";
import { Modal } from "@/components/modal";
import { useShell } from "@/components/shell/shell-context";
import { apiFetch } from "@/lib/client-api";
import { AutosaveQueue, type KeySaveStatus } from "./autosave-queue";
import { BlockEditor } from "./block-editor";
import { blocksToMarkdown, markdownToBlocks, type EditorBlock, type InsertPoint } from "./blocks";
import { uploadImages } from "./image-upload";
import { NoteImageInserter } from "./note-image-inserter";
import { OpenNote } from "./open-note";
import {
  applyMetadataSummaryPatch,
  isChangedElsewhere,
  MetadataUpdater,
  overlayUnsavedNote,
  textChangedElsewhere,
  type NoteAutosavePatch,
  type NoteMetadataField,
  type NoteMetadataFields,
} from "./note-overlay";
import { NotesTree, type NoteSummary } from "./notes-tree";

export type FullNote = NoteSummary & {
  content: string;
};

export type NoteProjectOption = {
  id: string;
  title: string;
  color: string;
};

export type NoteTagOption = {
  id: string;
  name: string;
  color: string;
};

const PRESET_EMOJIS = [
  "📝", "📘", "💡", "🎯", "🚀", "📌", "🧠", "⚡",
  "🌱", "✨", "🔥", "📚", "🗂️", "✅", "🛠️", "🌍",
  "🎨", "💼", "🏠", "📅", "❤️", "👋", "🔍", "🧪",
];

function collectDescendants(pages: readonly NoteSummary[], rootId: string): Set<string> {
  const result = new Set<string>([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of pages) {
      if (p.parentId && result.has(p.parentId) && !result.has(p.id)) {
        result.add(p.id);
        grew = true;
      }
    }
  }
  return result;
}

/** Markdown as it is after loading. Text on screen can also have empty blocks, which loading drops. */
const normalizeMarkdown = (content: string) => blocksToMarkdown(markdownToBlocks(content));

export function NotesWorkspace({
  initialPages,
  initialSelected,
  initialProjects,
  initialTags,
  initialTagFilter,
}: {
  initialPages: NoteSummary[];
  initialSelected: FullNote | null;
  initialProjects: NoteProjectOption[];
  initialTags: NoteTagOption[];
  initialTagFilter: string | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const originPathRef = useRef(pathname);
  originPathRef.current = pathname;
  const { notify } = useShell();

  const [pages, setPages] = useState<NoteSummary[]>(initialPages);
  const [projects, setProjects] = useState<NoteProjectOption[]>(initialProjects);
  const [allTags, setAllTags] = useState<NoteTagOption[]>(initialTags);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelected?.id ?? null);
  const [activeTag, setActiveTag] = useState<string | null>(initialTagFilter);
  const [treeOpen, setTreeOpen] = useState(true);

  // Active editor fields
  const [title, setTitle] = useState(initialSelected?.title ?? "");
  const [icon, setIcon] = useState<string | null>(initialSelected?.icon ?? null);
  const [isFavorite, setIsFavorite] = useState(initialSelected?.isFavorite ?? false);
  const [projectId, setProjectId] = useState<string | null>(initialSelected?.projectId ?? null);
  const [parentId, setParentId] = useState<string | null>(initialSelected?.parentId ?? null);
  const [pageTags, setPageTags] = useState<string[]>(initialSelected?.tags ?? []);
  const [blocks, setBlocks] = useState<EditorBlock[]>(() =>
    initialSelected ? markdownToBlocks(initialSelected.content) : [],
  );

  const [loadingPage, setLoadingPage] = useState(false);
  const [saveStatus, setSaveStatus] = useState<KeySaveStatus>("saved");
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [customEmoji, setCustomEmoji] = useState("");
  const [tagDraft, setTagDraft] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<NoteSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  const activePageIdRef = useRef<string | null>(initialSelected?.id ?? null);
  /** Version of the open note on screen, including this page's own saves. */
  const shownUpdatedAtRef = useRef<string | null>(initialSelected?.updatedAt ?? null);
  const shownTitleRef = useRef(title);
  shownTitleRef.current = title;
  const [openNote] = useState(() => new OpenNote(() => activePageIdRef.current, blocks, setBlocks));
  useEffect(() => openNote.enterPage(), [openNote]);
  const [uploadingNoteIds, setUploadingNoteIds] = useState<string[]>([]);
  const uploadingNoteIdsRef = useRef(uploadingNoteIds);
  uploadingNoteIdsRef.current = uploadingNoteIds;
  /**
   * Shows text that the AI chat wrote, or the next autosave would overwrite it. Every save returns
   * the whole note, so this also runs on save responses.
   */
  const [takeServerText] = useState(() => (server: FullNote) => {
    // An image still uploading exists only on screen. A later refresh brings the text then.
    if (server.id !== activePageIdRef.current || uploadingNoteIdsRef.current.includes(server.id)) return;
    const changed = textChangedElsewhere(
      server,
      {
        title: shownTitleRef.current,
        content: blocksToMarkdown(openNote.blocks()),
        updatedAt: shownUpdatedAtRef.current,
      },
      queueRef.current?.getUnsaved(server.id) ?? null,
      normalizeMarkdown,
    );
    if (!changed) return;
    if (changed.title !== undefined) setTitle(changed.title);
    if (changed.content !== undefined) openNote.show(markdownToBlocks(changed.content));
    shownUpdatedAtRef.current = server.updatedAt;
  });
  const [imageInserter] = useState(
    () =>
      new NoteImageInserter(
        {
          id: () => openNote.id(),
          blocks: () => openNote.blocks(),
          change: (noteId, next) => {
            openNote.showEdit(noteId, next);
            queueRef.current?.schedule(noteId, { content: blocksToMarkdown(next) });
          },
        },
        uploadImages,
      ),
  );
  const selectionSeqRef = useRef(0);
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  // Per-note autosave queue exclusively for title/content so rejected 4xx metadata changes never block text saves
  const queueRef = useRef<AutosaveQueue<NoteAutosavePatch, FullNote> | null>(null);
  if (!queueRef.current) {
    queueRef.current = new AutosaveQueue<NoteAutosavePatch, FullNote>({
      delayMs: 450,
      merge: (earlier, later) => ({ ...earlier, ...later }),
      send: (pageId, body, opts) =>
        apiRequest<FullNote>(`/api/pages/${pageId}`, {
          method: "PATCH",
          body,
          keepalive: opts.keepalive,
          originPath: originPathRef.current,
          forceRefresh: opts.forceRefresh,
        }),
      estimateBytes: (body) => new TextEncoder().encode(JSON.stringify(body)).length,
      onSaved: (pageId, updated, payload) => {
        takeServerText(updated);
        // Update only title (if this save wrote title and no newer title edit is queued) + updatedAt
        // so content autosaves never overwrite optimistic metadata changes.
        const queuedTitle = queueRef.current?.getUnsaved(pageId)?.title;
        setPages((prev) =>
          prev.map((item) =>
            item.id === pageId
              ? {
                  ...item,
                  title: payload.title !== undefined && queuedTitle === undefined ? updated.title : item.title,
                  updatedAt: updated.updatedAt,
                }
              : item,
          ),
        );
      },
      onError: (_pageId, cause) => {
        notifyRef.current(cause instanceof Error ? cause.message : "Could not save note.");
      },
      onStatusChange: (pageId, status) => {
        if (activePageIdRef.current === pageId) {
          setSaveStatus(status);
        }
      },
    });
  }

  // Serialized per-note metadata updater with field-level sequence tracking and server-confirmed rollback
  const metadataRef = useRef<MetadataUpdater<FullNote> | null>(null);
  if (!metadataRef.current) {
    metadataRef.current = new MetadataUpdater<FullNote>({
      send: (pageId, patch) =>
        apiFetch<FullNote>(`/api/pages/${pageId}`, {
          method: "PATCH",
          body: patch,
          originPath: originPathRef.current,
        }),
      onSuccess: (pageId, field, value, updated) => {
        takeServerText(updated);
        // Patch only the changed metadata field + updatedAt so an in-flight title edit in the sidebar is never overwritten
        setPages((prev) =>
          prev.map((item) =>
            item.id === pageId ? applyMetadataSummaryPatch(item, field, value, updated.updatedAt) : item,
          ),
        );
      },
      onRollback: (pageId, field, committedValue, cause) => {
        setPages((prev) =>
          prev.map((item) => (item.id === pageId ? { ...item, [field]: committedValue } : item)),
        );
        if (activePageIdRef.current === pageId) {
          switch (field) {
            case "icon":
              setIcon(committedValue as string | null);
              break;
            case "isFavorite":
              setIsFavorite(committedValue as boolean);
              break;
            case "projectId":
              setProjectId(committedValue as string | null);
              break;
            case "parentId":
              setParentId(committedValue as string | null);
              break;
            case "tags":
              setPageTags(committedValue as string[]);
              break;
          }
        }
        notifyRef.current(cause instanceof Error ? cause.message : "Could not update note.");
      },
    });
    if (initialSelected) {
      metadataRef.current.syncCommitted(initialSelected.id, {
        icon: initialSelected.icon,
        isFavorite: initialSelected.isFavorite,
        projectId: initialSelected.projectId,
        parentId: initialSelected.parentId,
        tags: initialSelected.tags,
      });
    }
  }

  const applyLoadedNote = useCallback((full: FullNote) => {
    const merged = overlayUnsavedNote(full, queueRef.current?.getUnsaved(full.id) ?? null);
    metadataRef.current?.syncCommitted(full.id, {
      icon: full.icon,
      isFavorite: full.isFavorite,
      projectId: full.projectId,
      parentId: full.parentId,
      tags: full.tags,
    });
    const sameNote = activePageIdRef.current === merged.id;
    activePageIdRef.current = merged.id;
    shownUpdatedAtRef.current = full.updatedAt;
    setSelectedId(merged.id);
    // A blank title is never saved: the user has just cleared it to type a new one.
    if (!sameNote || shownTitleRef.current.trim() !== "") setTitle(merged.title);
    setIcon(merged.icon);
    setIsFavorite(merged.isFavorite);
    setProjectId(merged.projectId);
    setParentId(merged.parentId);
    setPageTags(merged.tags);
    // Showing the same text again would only move the cursor.
    const sameText = normalizeMarkdown(merged.content) === normalizeMarkdown(blocksToMarkdown(openNote.blocks()));
    if (!sameNote || !sameText) openNote.show(markdownToBlocks(merged.content));
    setSaveStatus(queueRef.current?.getStatus(merged.id) ?? "saved");
  }, [openNote]);

  useEffect(() => setPages(initialPages), [initialPages]);
  useEffect(() => setProjects(initialProjects), [initialProjects]);
  useEffect(() => setAllTags(initialTags), [initialTags]);
  useEffect(() => setActiveTag(initialTagFilter), [initialTagFilter]);
  const syncUrl = useCallback((pageId: string | null) => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (pageId) url.searchParams.set("id", pageId);
    else url.searchParams.delete("id");
    window.history.replaceState(null, "", url.toString());
  }, []);

  useEffect(() => {
    if (!initialSelected || initialSelected.id === activePageIdRef.current) return;
    // Flush the outgoing note before switching via external route navigation (e.g. Command Palette)
    const outgoingId = activePageIdRef.current;
    if (outgoingId) {
      void queueRef.current?.flush(outgoingId);
    }
    applyLoadedNote(initialSelected);
  }, [initialSelected, applyLoadedNote]);
  // Show changes made elsewhere, or the next autosave would overwrite them with the old text.
  useEffect(() => {
    if (!initialSelected || initialSelected.id !== activePageIdRef.current) return;
    // An image still uploading exists only on screen.
    if (uploadingNoteIdsRef.current.includes(initialSelected.id)) return;
    // This refresh may be older than a metadata edit on its way, so only its text is safe to take.
    if (metadataRef.current?.isSaving(initialSelected.id)) {
      takeServerText(initialSelected);
      return;
    }
    const unsaved = queueRef.current?.getUnsaved(initialSelected.id) ?? null;
    if (isChangedElsewhere(initialSelected.updatedAt, shownUpdatedAtRef.current, unsaved)) {
      applyLoadedNote(initialSelected);
    }
  }, [initialSelected, applyLoadedNote, takeServerText]);
  // Keep the open note in the URL, so a refresh stays on it and the AI chat panel knows which one it is.
  useEffect(() => {
    if (initialSelected) syncUrl(activePageIdRef.current);
  }, [initialSelected, syncUrl]);

  const flushCurrentNote = useCallback(async (): Promise<boolean> => {
    const id = activePageIdRef.current;
    if (!id || !queueRef.current) return true;
    return queueRef.current.flush(id);
  }, []);

  const commitMetadataField = useCallback(
    <K extends NoteMetadataField>(
      pageId: string,
      field: K,
      nextValue: NoteMetadataFields[K],
      baselineValue: NoteMetadataFields[K],
    ) => {
      void metadataRef.current?.update(pageId, field, nextValue, baselineValue);
    },
    [],
  );

  // Flush with normal fetch on tab hide / unmount (updating status/retry cleanly), and keepalive only on pagehide
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        void queueRef.current?.flushAll();
      }
    };
    const handlePageHide = () => {
      void queueRef.current?.flushAll({ keepalive: true, forceRefresh: true });
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("pagehide", handlePageHide);
      void queueRef.current?.flushAll({ forceRefresh: true });
    };
  }, []);

  const handleClearTag = useCallback(() => {
    setActiveTag(null);
    const params = new URLSearchParams();
    if (selectedId) params.set("id", selectedId);
    const qs = params.toString();
    router.replace(qs ? `/notes?${qs}` : "/notes", { scroll: false });
  }, [router, selectedId]);

  const selectPage = useCallback(
    async (id: string) => {
      if (id === activePageIdRef.current) return;
      const seq = (selectionSeqRef.current += 1);

      const flushed = await flushCurrentNote();
      if (!flushed || seq !== selectionSeqRef.current) return;

      setEmojiOpen(false);
      setLoadingPage(true);
      try {
        const full = await apiFetch<FullNote>(`/api/pages/${id}`);
        if (seq !== selectionSeqRef.current) return;
        applyLoadedNote(full);
        syncUrl(id);
      } catch {
        if (seq === selectionSeqRef.current) {
          notify("Could not load note.");
        }
      } finally {
        if (seq === selectionSeqRef.current) setLoadingPage(false);
      }
    },
    [applyLoadedNote, flushCurrentNote, notify, syncUrl],
  );

  async function createNewPage(targetParentId: string | null) {
    const flushed = await flushCurrentNote();
    if (!flushed) return;
    const seq = (selectionSeqRef.current += 1);
    setLoadingPage(false);
    try {
      const created = await apiFetch<FullNote>("/api/pages", {
        method: "POST",
        body: {
          title: targetParentId ? "Untitled subpage" : "Untitled note",
          parentId: targetParentId,
          icon: targetParentId ? "📄" : "📝",
          content: "",
        },
      });
      const summary: NoteSummary = {
        id: created.id,
        parentId: created.parentId,
        title: created.title,
        icon: created.icon,
        tags: created.tags,
        projectId: created.projectId,
        isFavorite: created.isFavorite,
        createdAt: created.createdAt,
        updatedAt: created.updatedAt,
      };
      // Always add the created note to the sidebar even if another selection superseded focus
      setPages((prev) => (prev.some((p) => p.id === summary.id) ? prev : [summary, ...prev]));
      if (seq !== selectionSeqRef.current) return;

      setLoadingPage(false);
      metadataRef.current?.syncCommitted(created.id, {
        icon: created.icon,
        isFavorite: created.isFavorite,
        projectId: created.projectId,
        parentId: created.parentId,
        tags: created.tags,
      });
      setSelectedId(created.id);
      activePageIdRef.current = created.id;
      setTitle(created.title);
      setIcon(created.icon);
      setIsFavorite(created.isFavorite);
      setProjectId(created.projectId);
      setParentId(created.parentId);
      setPageTags(created.tags);
      openNote.show(markdownToBlocks(created.content));
      setSaveStatus("saved");
      syncUrl(created.id);
      notify("Note created");
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "Could not create note.");
    }
  }

  async function confirmDeletePage() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await apiFetch<void>(`/api/pages/${deleteTarget.id}`, { method: "DELETE" });
      const deletedId = deleteTarget.id;
      const fallbackParent = deleteTarget.parentId;
      queueRef.current?.discard(deletedId);
      metadataRef.current?.discard(deletedId);

      const remaining = pages
        .filter((p) => p.id !== deletedId)
        .map((p) => (p.parentId === deletedId ? { ...p, parentId: fallbackParent } : p));
      setPages(remaining);
      setDeleteTarget(null);
      notify("Note deleted");

      if (activePageIdRef.current === deletedId) {
        // Clear active note immediately so a failed fallback load can never leave the deleted note editable
        activePageIdRef.current = null;
        setSelectedId(null);
        setTitle("");
        setIcon(null);
        setIsFavorite(false);
        setProjectId(null);
        setParentId(null);
        setPageTags([]);
        openNote.show([]);
        setSaveStatus("saved");
        syncUrl(null);

        if (remaining.length > 0) {
          await selectPage(remaining[0].id);
        }
      }
    } catch {
      notify("Could not delete note.");
    } finally {
      setDeleting(false);
    }
  }

  function handleTitleChange(nextTitle: string) {
    setTitle(nextTitle);
    if (!selectedId) return;
    const trimmed = nextTitle.trim();
    if (!trimmed) return;
    setPages((prev) => prev.map((p) => (p.id === selectedId ? { ...p, title: trimmed } : p)));
    queueRef.current?.schedule(selectedId, { title: trimmed });
  }

  function handleBlocksChange(nextBlocks: EditorBlock[]) {
    openNote.showEdit(selectedId, nextBlocks);
    if (!selectedId) return;
    const md = blocksToMarkdown(nextBlocks);
    queueRef.current?.schedule(selectedId, { content: md });
  }

  async function handleAddImages(files: File[], point: InsertPoint): Promise<string | null> {
    if (!selectedId) return null;
    const noteId = selectedId;
    setUploadingNoteIds((prev) => [...prev, noteId]);
    const { focusId, error } = await imageInserter.add(noteId, files, point);
    setUploadingNoteIds((prev) => prev.toSpliced(prev.indexOf(noteId), 1));
    if (error) notify(error);
    return focusId;
  }

  function handleIconChange(nextIcon: string | null) {
    setEmojiOpen(false);
    if (!selectedId) return;
    const pageId = selectedId;
    const prevIcon = icon;
    setIcon(nextIcon);
    setPages((prev) => prev.map((p) => (p.id === pageId ? { ...p, icon: nextIcon } : p)));
    commitMetadataField(pageId, "icon", nextIcon, prevIcon);
  }

  function handleToggleFavorite() {
    if (!selectedId) return;
    const pageId = selectedId;
    const prevFav = isFavorite;
    const next = !prevFav;
    setIsFavorite(next);
    setPages((prev) => prev.map((p) => (p.id === pageId ? { ...p, isFavorite: next } : p)));
    commitMetadataField(pageId, "isFavorite", next, prevFav);
  }

  function handleProjectChange(nextProjectId: string) {
    if (!selectedId) return;
    const pageId = selectedId;
    const prevProject = projectId;
    const value = nextProjectId || null;
    setProjectId(value);
    setPages((prev) => prev.map((p) => (p.id === pageId ? { ...p, projectId: value } : p)));
    commitMetadataField(pageId, "projectId", value, prevProject);
  }

  function handleParentChange(nextParentId: string) {
    if (!selectedId) return;
    const pageId = selectedId;
    const prevParent = parentId;
    const value = nextParentId || null;
    setParentId(value);
    setPages((prev) => prev.map((p) => (p.id === pageId ? { ...p, parentId: value } : p)));
    commitMetadataField(pageId, "parentId", value, prevParent);
  }

  async function addTagToPage(raw: string) {
    if (!selectedId) return;
    const pageId = selectedId;
    const name = raw.trim().replace(/^#/, "");
    if (!name || name.length > 50) return;
    if (pageTags.includes(name)) {
      setTagDraft("");
      return;
    }
    const prevTags = pageTags;
    const nextTags = [...prevTags, name];
    setPageTags(nextTags);
    setPages((prev) => prev.map((p) => (p.id === pageId ? { ...p, tags: nextTags } : p)));
    setTagDraft("");
    commitMetadataField(pageId, "tags", nextTags, prevTags);

    if (!allTags.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
      try {
        const created = await registerTag(name);
        if (created) {
          setAllTags((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
        }
      } catch (cause) {
        notify(cause instanceof Error ? cause.message : "Tag saved on note, but could not register globally.");
      }
    }
  }

  function removeTagFromPage(name: string) {
    if (!selectedId) return;
    const pageId = selectedId;
    const prevTags = pageTags;
    const nextTags = prevTags.filter((t) => t !== name);
    setPageTags(nextTags);
    setPages((prev) => prev.map((p) => (p.id === pageId ? { ...p, tags: nextTags } : p)));
    commitMetadataField(pageId, "tags", nextTags, prevTags);
  }

  function handleTagKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      void addTagToPage(tagDraft);
    }
  }

  const invalidParents = useMemo(
    () => (selectedId ? collectDescendants(pages, selectedId) : new Set<string>()),
    [pages, selectedId],
  );
  const eligibleParents = useMemo(
    () => pages.filter((p) => !invalidParents.has(p.id)),
    [pages, invalidParents],
  );

  const selectedSummary = useMemo(
    () => pages.find((p) => p.id === selectedId) ?? null,
    [pages, selectedId],
  );

  const breadcrumbs = useMemo(() => {
    if (!selectedSummary) return [];
    const byId = new Map(pages.map((p) => [p.id, p]));
    const trail: NoteSummary[] = [];
    let cursor: NoteSummary | undefined = selectedSummary;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      trail.unshift(cursor);
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    }
    return trail;
  }, [pages, selectedSummary]);

  const tagSuggestions = useMemo(() => {
    const q = tagDraft.trim().toLowerCase();
    return allTags.filter(
      (t) => !pageTags.includes(t.name) && (!q || t.name.toLowerCase().includes(q)),
    );
  }, [allTags, pageTags, tagDraft]);

  return (
    <div className="mx-auto flex min-h-[calc(100dvh-7.5rem)] max-w-7xl flex-col gap-4 lg:flex-row">
      {/* Collapsible Sidebar Tree */}
      {treeOpen && (
        <aside className="w-full shrink-0 overflow-hidden rounded-2xl border border-line bg-surface lg:w-64 xl:w-72">
          <NotesTree
            pages={pages}
            selectedId={selectedId}
            activeTag={activeTag}
            onClearTag={handleClearTag}
            onSelect={(id) => void selectPage(id)}
            onCreatePage={(pId) => void createNewPage(pId)}
          />
        </aside>
      )}

      {/* Main Editor Pane */}
      <section className="flex min-w-0 flex-1 flex-col overflow-x-clip rounded-2xl border border-line bg-surface">
        {/* Top Control Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setTreeOpen((open) => !open)}
              aria-label={treeOpen ? "Collapse notes tree" : "Expand notes tree"}
              aria-expanded={treeOpen}
              className="grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-bg hover:text-fg"
            >
              {treeOpen ? (
                <PanelLeftClose className="size-4 rtl:-scale-x-100" aria-hidden="true" />
              ) : (
                <PanelLeftOpen className="size-4 rtl:-scale-x-100" aria-hidden="true" />
              )}
            </button>

            {breadcrumbs.length > 0 ? (
              <>
                <h1 className="sr-only">Notes</h1>
                <nav aria-label="Note path" className="flex min-w-0 items-center gap-1 overflow-x-auto text-xs text-muted">
                  {breadcrumbs.map((crumb, idx) => (
                    <span key={crumb.id} className="flex items-center gap-1 whitespace-nowrap">
                      {idx > 0 && <span aria-hidden="true">/</span>}
                      <button
                        type="button"
                        onClick={() => void selectPage(crumb.id)}
                        className={`max-w-[140px] truncate rounded px-1 py-0.5 hover:bg-bg hover:text-fg ${
                          idx === breadcrumbs.length - 1 ? "font-medium text-fg" : ""
                        }`}
                        dir="auto"
                      >
                        {crumb.icon ? `${crumb.icon} ` : ""}
                        {crumb.title}
                      </button>
                    </span>
                  ))}
                </nav>
              </>
            ) : (
              <h1 className="text-sm font-semibold">Notes</h1>
            )}
          </div>

          {selectedId && (
            <div className="flex items-center gap-1.5">
              {/* Auto-save indicator + Retry on error */}
              <span
                role="status"
                aria-live="polite"
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs ${
                  saveStatus === "error"
                    ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                    : "bg-bg text-muted"
                }`}
              >
                {saveStatus === "saving" && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}
                {saveStatus === "saved" && <Check className="size-3 text-emerald-500" aria-hidden="true" />}
                <span>
                  {saveStatus === "saving"
                    ? "Saving..."
                    : saveStatus === "unsaved"
                      ? "Editing..."
                      : saveStatus === "error"
                        ? "Save failed"
                        : "Saved"}
                </span>
                {saveStatus === "error" && (
                  <button
                    type="button"
                    onClick={() => void flushCurrentNote()}
                    className="ms-1 inline-flex items-center gap-0.5 font-semibold underline hover:no-underline"
                  >
                    <RotateCcw className="size-3" aria-hidden="true" />
                    <span>Retry</span>
                  </button>
                )}
              </span>

              <button
                type="button"
                onClick={handleToggleFavorite}
                aria-pressed={isFavorite}
                aria-label={isFavorite ? "Unpin note" : "Pin note to dashboard"}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                  isFavorite
                    ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                    : "border-line bg-bg text-muted hover:text-fg"
                }`}
              >
                <Pin className="size-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">{isFavorite ? "Pinned" : "Pin"}</span>
              </button>

              <button
                type="button"
                onClick={() => void createNewPage(selectedId)}
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-bg px-2.5 text-xs font-medium text-muted hover:border-accent hover:text-fg"
              >
                <Plus className="size-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Subpage</span>
              </button>

              <button
                type="button"
                onClick={() => selectedSummary && setDeleteTarget(selectedSummary)}
                aria-label="Delete current note"
                className="grid size-8 place-items-center rounded-lg text-muted hover:bg-rose-500/10 hover:text-rose-600"
              >
                <Trash2 className="size-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {/* Editor Body */}
        {!selectedId ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-10 text-center">
            <h1 className="text-xl font-semibold">Your Knowledge Base</h1>
            <p className="max-w-sm text-sm text-muted">
              Select a note from the sidebar or create a new page with nested subpages, checklists, and slash commands.
            </p>
            <button
              type="button"
              onClick={() => void createNewPage(null)}
              className="mt-2 inline-flex h-10 items-center gap-2 rounded-lg bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover"
            >
              <FilePlus className="size-4" aria-hidden="true" />
              <span>Create first note</span>
            </button>
          </div>
        ) : loadingPage ? (
          <div className="flex flex-1 items-center justify-center p-12 text-sm text-muted">
            <Loader2 className="me-2 size-4 animate-spin" aria-hidden="true" />
            <span>Loading note...</span>
          </div>
        ) : (
          <div className="mx-auto w-full max-w-3xl flex-1 space-y-5 p-5 sm:p-8">
            {/* Emoji Picker + Editable Title */}
            <div className="flex items-start gap-3">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setEmojiOpen((open) => !open)}
                  aria-label="Choose page icon"
                  aria-expanded={emojiOpen}
                  className="grid size-12 place-items-center rounded-xl border border-line bg-bg text-2xl transition-colors hover:border-accent"
                >
                  {icon || <Smile className="size-5 text-muted" aria-hidden="true" />}
                </button>

                {emojiOpen && (
                  <div className="absolute start-0 top-full z-30 mt-2 w-64 rounded-xl border border-line bg-surface p-3 shadow-xl">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-xs font-medium text-muted">Page icon</span>
                      {icon && (
                        <button
                          type="button"
                          onClick={() => handleIconChange(null)}
                          className="text-xs text-muted hover:text-rose-600"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-6 gap-1">
                      {PRESET_EMOJIS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => handleIconChange(emoji)}
                          className="grid size-9 place-items-center rounded-lg text-lg hover:bg-bg"
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                    <div className="mt-2 flex gap-1.5 border-t border-line pt-2">
                      <input
                        type="text"
                        dir="auto"
                        maxLength={8}
                        value={customEmoji}
                        onChange={(event) => setCustomEmoji(event.target.value)}
                        placeholder="Custom..."
                        aria-label="Custom emoji"
                        className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-bg px-2 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (customEmoji.trim()) {
                            handleIconChange(customEmoji.trim());
                            setCustomEmoji("");
                          }
                        }}
                        className="h-8 rounded-lg bg-accent px-2.5 text-xs font-medium text-white hover:bg-accent-hover"
                      >
                        Set
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="min-w-0 flex-1">
                <label htmlFor="note-title-input" className="sr-only">
                  Page title
                </label>
                <input
                  id="note-title-input"
                  type="text"
                  dir="auto"
                  maxLength={300}
                  value={title}
                  onChange={(event) => handleTitleChange(event.target.value)}
                  onBlur={() => void flushCurrentNote()}
                  placeholder="Untitled"
                  className="w-full bg-transparent text-2xl font-bold tracking-tight text-fg outline-none placeholder:text-muted/60 sm:text-3xl"
                />
              </div>
            </div>

            {/* Metadata Controls: Project, Parent Folder, Tags */}
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-bg/50 px-3.5 py-2.5 text-xs">
              <label className="flex items-center gap-1.5 text-muted">
                <FolderKanban className="size-3.5 shrink-0" aria-hidden="true" />
                <span>Project</span>
                <select
                  value={projectId ?? ""}
                  onChange={(event) => handleProjectChange(event.target.value)}
                  className="ms-1 h-7 rounded-md border border-line bg-surface px-2 text-xs text-fg"
                >
                  <option value="">None</option>
                  {projects.map((proj) => (
                    <option key={proj.id} value={proj.id}>
                      {proj.title}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-1.5 text-muted">
                <FolderTree className="size-3.5 shrink-0" aria-hidden="true" />
                <span>Parent</span>
                <select
                  value={parentId ?? ""}
                  onChange={(event) => handleParentChange(event.target.value)}
                  className="ms-1 h-7 max-w-[160px] rounded-md border border-line bg-surface px-2 text-xs text-fg"
                >
                  <option value="">Top level</option>
                  {eligibleParents.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              </label>

              {/* Tags */}
              <div className="flex flex-1 flex-wrap items-center gap-1.5">
                <TagIcon className="size-3.5 shrink-0 text-muted" aria-hidden="true" />
                {pageTags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-2 py-0.5 text-xs font-medium text-accent-fg"
                  >
                    <span dir="auto">#{tag}</span>
                    <button
                      type="button"
                      onClick={() => removeTagFromPage(tag)}
                      aria-label={`Remove tag ${tag}`}
                      className="rounded-full p-0.5 hover:bg-indigo-500/25"
                    >
                      <X className="size-2.5" aria-hidden="true" />
                    </button>
                  </span>
                ))}
                <div className="relative">
                  <input
                    type="text"
                    dir="auto"
                    maxLength={51}
                    list="note-tag-suggestions"
                    aria-label="Add tag"
                    placeholder="+ Add tag"
                    value={tagDraft}
                    onChange={(event) => setTagDraft(event.target.value)}
                    onKeyDown={handleTagKeyDown}
                    onBlur={() => {
                      if (tagDraft.trim()) void addTagToPage(tagDraft);
                    }}
                    className="h-7 w-28 rounded-md border border-transparent bg-transparent px-1.5 text-xs text-fg outline-none placeholder:text-muted focus:border-line focus:bg-surface"
                  />
                  <datalist id="note-tag-suggestions">
                    {tagSuggestions.map((t) => (
                      <option key={t.id} value={t.name} />
                    ))}
                  </datalist>
                </div>
              </div>
            </div>

            {/* Rich Block Editor */}
            <BlockEditor
              blocks={blocks}
              onChange={handleBlocksChange}
              onAddImages={handleAddImages}
              uploading={uploadingNoteIds.includes(selectedId)}
              onBlur={() => void flushCurrentNote()}
            />
          </div>
        )}
      </section>

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <Modal label="Delete note" onClose={() => setDeleteTarget(null)}>
          <div className="space-y-4 p-5">
            <h2 className="text-lg font-semibold">Delete note?</h2>
            <p className="text-sm text-muted">
              Are you sure you want to delete{" "}
              <strong className="text-fg" dir="auto">
                {deleteTarget.title}
              </strong>
              ? Any subpages inside it will be moved up one level.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="h-10 rounded-lg border border-line px-4 text-sm font-medium hover:border-accent"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void confirmDeletePage()}
                className="h-10 rounded-lg bg-rose-600 px-4 text-sm font-medium text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {deleting ? "Deleting..." : "Delete note"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
