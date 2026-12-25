"use client";

import { Trash2, X } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { Modal } from "@/components/modal";

export type ProjectStatus = "active" | "on_hold" | "completed" | "archived";

export type ProjectItem = {
  id: string;
  title: string;
  description: string;
  color: string;
  status: ProjectStatus;
  targetDate: string | null;
  createdAt: string;
};

const PROJECT_COLORS = [
  "#6366F1",
  "#0EA5E9",
  "#10B981",
  "#F59E0B",
  "#F43F5E",
  "#8B5CF6",
  "#EC4899",
  "#14B8A6",
];

const FIELD = "h-10 w-full rounded-lg border border-line bg-bg px-3 text-sm text-fg outline-none focus:border-accent";

export function ProjectModal({
  project,
  onSave,
  onDelete,
  onClose,
}: {
  project: ProjectItem | null;
  onSave: (
    input: {
      title: string;
      description: string;
      status: ProjectStatus;
      targetDate: string | null;
      color: string;
    },
    existingId?: string,
  ) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
  onClose: () => void;
}) {
  const titleId = useId();
  const descId = useId();
  const statusId = useId();
  const dateId = useId();
  const colorId = useId();

  const [title, setTitle] = useState(project?.title ?? "");
  const [description, setDescription] = useState(project?.description ?? "");
  const [status, setStatus] = useState<ProjectStatus>(project?.status ?? "active");
  const [targetDate, setTargetDate] = useState(project?.targetDate ?? "");
  const [color, setColor] = useState(project?.color ?? "#6366F1");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setError("Project title is required.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onSave(
        {
          title: trimmed,
          description,
          status,
          targetDate: targetDate || null,
          color: /^#[0-9a-f]{6}$/i.test(color) ? color : "#6366F1",
        },
        project?.id,
      );
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save project.");
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!project || !onDelete) return;
    setSaving(true);
    try {
      await onDelete(project.id);
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete project.");
      setSaving(false);
    }
  }

  return (
    <Modal label={project ? "Edit project" : "New project"} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{project ? "Edit Project" : "New Project"}</h2>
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
            type="text"
            required
            autoFocus
            dir="auto"
            maxLength={300}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="e.g. Launch Personal Website"
            className={FIELD}
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor={descId} className="block text-xs font-medium text-muted">
            Description &amp; Goal
          </label>
          <textarea
            id={descId}
            rows={3}
            dir="auto"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Define what success looks like for this project..."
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
              value={status}
              onChange={(event) => setStatus(event.target.value as ProjectStatus)}
              className={FIELD}
            >
              <option value="active">Active</option>
              <option value="on_hold">On Hold</option>
              <option value="completed">Completed</option>
              <option value="archived">Archived</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor={dateId} className="block text-xs font-medium text-muted">
              Target date
            </label>
            <input
              id={dateId}
              type="date"
              value={targetDate}
              onChange={(event) => setTargetDate(event.target.value)}
              className={FIELD}
            />
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor={colorId} className="text-xs font-medium text-muted">
              Color
            </label>
            <input
              id={colorId}
              type="color"
              value={color}
              onChange={(event) => setColor(event.target.value)}
              className="h-7 w-10 cursor-pointer rounded border border-line bg-transparent"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            {PROJECT_COLORS.map((swatch) => (
              <button
                key={swatch}
                type="button"
                onClick={() => setColor(swatch)}
                aria-label={`Select color ${swatch}`}
                aria-pressed={color.toLowerCase() === swatch.toLowerCase()}
                className={`size-8 rounded-full border-2 transition-transform ${
                  color.toLowerCase() === swatch.toLowerCase()
                    ? "scale-110 border-fg"
                    : "border-transparent hover:scale-105"
                }`}
                style={{ backgroundColor: swatch }}
              />
            ))}
          </div>
        </div>

        {error && (
          <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          {project && onDelete ? (
            confirmDelete ? (
              <div className="flex items-center gap-2">
                <span className="text-xs text-rose-600 dark:text-rose-400">
                  Delete project? (Tasks &amp; notes stay)
                </span>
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
            )
          ) : (
            <span />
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
              {saving ? "Saving..." : project ? "Save changes" : "Create project"}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
