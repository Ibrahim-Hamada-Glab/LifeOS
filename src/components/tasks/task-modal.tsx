"use client";

import { Plus, Trash2, X } from "lucide-react";
import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import { Modal } from "@/components/modal";
import type { TaskItem, TaskPriority, TaskProjectOption, TaskStatus, TaskTagOption } from "./types";

const FIELD = "h-10 w-full rounded-lg border border-line bg-bg px-3 text-sm text-fg outline-none focus:border-accent";
const MAX_TAG_LENGTH = 50;

export function TaskEditModal({
  task,
  projects,
  allTags,
  onSave,
  onDelete,
  onEnsureTag,
  onClose,
}: {
  task: TaskItem;
  projects: readonly TaskProjectOption[];
  allTags: readonly TaskTagOption[];
  onSave: (id: string, patch: Partial<TaskItem>) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onEnsureTag: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const titleId = useId();
  const descId = useId();
  const statusId = useId();
  const priorityId = useId();
  const dueId = useId();
  const projectIdInput = useId();
  const tagInputId = useId();

  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const [status, setStatus] = useState<TaskStatus>(task.status);
  const [priority, setPriority] = useState<TaskPriority>(task.priority);
  const [dueDate, setDueDate] = useState(task.dueDate ?? "");
  const [projectId, setProjectId] = useState(task.projectId ?? "");
  const [tags, setTags] = useState<string[]>(task.tags);
  const [tagDraft, setTagDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");

  function normalizeTag(raw: string): string {
    return raw.trim().replace(/^#/, "").trim();
  }

  function addTag(raw: string) {
    const clean = normalizeTag(raw);
    if (!clean) {
      setTagDraft("");
      return;
    }
    if (clean.length > MAX_TAG_LENGTH) {
      setError(`Tags must be at most ${MAX_TAG_LENGTH} characters.`);
      return;
    }
    setError("");
    if (!tags.includes(clean)) {
      setTags((prev) => [...prev, clean]);
      void onEnsureTag(clean);
    }
    setTagDraft("");
  }

  function handleTagKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      addTag(tagDraft);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setError("Title is required.");
      return;
    }

    const pendingTag = normalizeTag(tagDraft);
    if (pendingTag.length > MAX_TAG_LENGTH) {
      setError(`Tags must be at most ${MAX_TAG_LENGTH} characters.`);
      return;
    }

    setSaving(true);
    setError("");
    const finalTags = pendingTag ? [...new Set([...tags, pendingTag])] : tags;
    if (pendingTag) void onEnsureTag(pendingTag);
    try {
      await onSave(task.id, {
        title: trimmed,
        description,
        status,
        priority,
        dueDate: dueDate || null,
        projectId: projectId || null,
        tags: finalTags,
      });
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save task.");
      setSaving(false);
    }
  }

  async function handleDelete() {
    setSaving(true);
    try {
      await onDelete(task.id);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete task.");
      setSaving(false);
    }
  }

  return (
    <Modal label="Edit task" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Edit Task</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="grid size-8 place-items-center rounded-lg text-muted hover:bg-bg hover:text-fg"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-1.5">
          <label htmlFor={titleId} className="block text-xs font-medium text-muted">
            Title
          </label>
          <input
            id={titleId}
            name="title"
            type="text"
            required
            autoFocus
            maxLength={300}
            dir="auto"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            className={FIELD}
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor={descId} className="block text-xs font-medium text-muted">
            Description
          </label>
          <textarea
            id={descId}
            name="description"
            rows={3}
            dir="auto"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Add details, links, or notes..."
            className="w-full rounded-lg border border-line bg-bg p-3 text-sm text-fg outline-none focus:border-accent"
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor={statusId} className="block text-xs font-medium text-muted">
              Status
            </label>
            <select
              id={statusId}
              name="status"
              value={status}
              onChange={(event) => setStatus(event.target.value as TaskStatus)}
              className={FIELD}
            >
              <option value="todo">To Do</option>
              <option value="in_progress">Doing</option>
              <option value="done">Done</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor={priorityId} className="block text-xs font-medium text-muted">
              Priority
            </label>
            <select
              id={priorityId}
              name="priority"
              value={priority}
              onChange={(event) => setPriority(event.target.value as TaskPriority)}
              className={FIELD}
            >
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor={dueId} className="block text-xs font-medium text-muted">
              Due date
            </label>
            <input
              id={dueId}
              name="dueDate"
              type="date"
              value={dueDate}
              onChange={(event) => setDueDate(event.target.value)}
              className={FIELD}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor={projectIdInput} className="block text-xs font-medium text-muted">
              Project
            </label>
            <select
              id={projectIdInput}
              name="projectId"
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
              className={FIELD}
            >
              <option value="">No project</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Tags */}
        <div className="space-y-1.5">
          <label htmlFor={tagInputId} className="block text-xs font-medium text-muted">
            Tags
          </label>
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-bg p-2">
            {tags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-2 py-0.5 text-xs font-medium text-accent-fg"
              >
                <span dir="auto">#{tag}</span>
                <button
                  type="button"
                  onClick={() => setTags((prev) => prev.filter((t) => t !== tag))}
                  aria-label={`Remove tag ${tag}`}
                  className="rounded-full p-0.5 hover:bg-indigo-500/25"
                >
                  <X className="size-2.5" aria-hidden="true" />
                </button>
              </span>
            ))}
            <div className="flex flex-1 items-center gap-1">
              <input
                id={tagInputId}
                type="text"
                dir="auto"
                maxLength={MAX_TAG_LENGTH + 1}
                list="task-modal-tags"
                value={tagDraft}
                onChange={(event) => setTagDraft(event.target.value)}
                onKeyDown={handleTagKeyDown}
                placeholder="Type tag & press Enter"
                className="h-7 min-w-[110px] flex-1 bg-transparent px-1 text-xs outline-none placeholder:text-muted"
              />
              {normalizeTag(tagDraft) && (
                <button
                  type="button"
                  onClick={() => addTag(tagDraft)}
                  className="inline-flex h-6 items-center gap-0.5 rounded bg-surface px-1.5 text-[11px] font-medium text-accent-fg hover:bg-indigo-500/10"
                >
                  <Plus className="size-3" aria-hidden="true" />
                  Add
                </button>
              )}
            </div>
            <datalist id="task-modal-tags">
              {allTags
                .filter((t) => !tags.includes(t.name))
                .map((t) => (
                  <option key={t.id} value={t.name} />
                ))}
            </datalist>
          </div>
        </div>

        {error && (
          <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          {confirmDelete ? (
            <div className="flex items-center gap-2">
              <span className="text-xs text-rose-600 dark:text-rose-400">Delete permanently?</span>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleDelete()}
                className="h-9 rounded-lg bg-rose-600 px-3 text-xs font-medium text-white hover:bg-rose-700"
              >
                Confirm
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="h-9 rounded-lg border border-line px-2.5 text-xs"
              >
                Keep
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
            >
              <Trash2 className="size-3.5" aria-hidden="true" />
              <span>Delete</span>
            </button>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-lg border border-line px-4 text-sm font-medium hover:border-accent"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-10 rounded-lg bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60"
            >
              {saving ? "Saving..." : "Save changes"}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
