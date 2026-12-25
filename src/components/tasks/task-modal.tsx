"use client";

import { Plus, Trash2, X } from "lucide-react";
import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Modal } from "@/components/modal";
import { errorText } from "@/i18n/error-text";
import { MAX_RECURRENCE_INTERVAL } from "@/lib/limits";
import {
  RECURRENCE_RULES,
  type TaskItem,
  type TaskPriority,
  type TaskProjectOption,
  type TaskRecurrenceRule,
  type TaskStatus,
  type TaskTagOption,
} from "./types";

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
  const { t } = useTranslation(["tasks", "common"]);
  const titleId = useId();
  const descId = useId();
  const statusId = useId();
  const priorityId = useId();
  const dueId = useId();
  const projectIdInput = useId();
  const repeatId = useId();
  const intervalId = useId();
  const tagInputId = useId();

  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const [status, setStatus] = useState<TaskStatus>(task.status);
  const [priority, setPriority] = useState<TaskPriority>(task.priority);
  const [dueDate, setDueDate] = useState(task.dueDate ?? "");
  const [projectId, setProjectId] = useState(task.projectId ?? "");
  const [recurrenceRule, setRecurrenceRule] = useState<TaskRecurrenceRule>(task.recurrenceRule);
  const [recurrenceIntervalDraft, setRecurrenceIntervalDraft] = useState<string>(String(task.recurrenceInterval || 1));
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
      setError(t("modal.tagTooLong", { max: MAX_TAG_LENGTH }));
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
      setError(t("modal.titleRequired"));
      return;
    }

    const pendingTag = normalizeTag(tagDraft);
    if (pendingTag.length > MAX_TAG_LENGTH) {
      setError(t("modal.tagTooLong", { max: MAX_TAG_LENGTH }));
      return;
    }

    setSaving(true);
    setError("");
    const finalTags = pendingTag ? [...new Set([...tags, pendingTag])] : tags;
    if (pendingTag) void onEnsureTag(pendingTag);
    try {
      const parsedInterval = Number.parseInt(recurrenceIntervalDraft, 10);
      const clampedInterval = Number.isFinite(parsedInterval)
        ? Math.min(MAX_RECURRENCE_INTERVAL, Math.max(1, parsedInterval))
        : 1;
      await onSave(task.id, {
        title: trimmed,
        description,
        status,
        priority,
        dueDate: dueDate || null,
        projectId: projectId || null,
        recurrenceRule,
        recurrenceInterval: recurrenceRule === "none" ? 1 : clampedInterval,
        tags: finalTags,
      });
      onClose();
    } catch (cause) {
      setError(errorText(t, cause, t("modal.saveError")));
      setSaving(false);
    }
  }

  async function handleDelete() {
    setSaving(true);
    try {
      await onDelete(task.id);
      onClose();
    } catch (cause) {
      setError(errorText(t, cause, t("modal.deleteError")));
      setSaving(false);
    }
  }

  return (
    <Modal label={t("modal.dialogLabel")} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{t("modal.heading")}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("modal.closeAria")}
            className="grid size-8 place-items-center rounded-lg text-muted hover:bg-bg hover:text-fg"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-1.5">
          <label htmlFor={titleId} className="block text-xs font-medium text-muted">
            {t("common:labels.title")}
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
            {t("common:labels.description")}
          </label>
          <textarea
            id={descId}
            name="description"
            rows={3}
            dir="auto"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder={t("modal.descriptionPlaceholder")}
            className="w-full rounded-lg border border-line bg-bg p-3 text-sm text-fg outline-none focus:border-accent"
          />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor={statusId} className="block text-xs font-medium text-muted">
              {t("common:labels.status")}
            </label>
            <select
              id={statusId}
              name="status"
              value={status}
              onChange={(event) => setStatus(event.target.value as TaskStatus)}
              className={FIELD}
            >
              <option value="todo">{t("common:status.todo")}</option>
              <option value="in_progress">{t("common:status.in_progress")}</option>
              <option value="done">{t("common:status.done")}</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor={priorityId} className="block text-xs font-medium text-muted">
              {t("common:labels.priority")}
            </label>
            <select
              id={priorityId}
              name="priority"
              value={priority}
              onChange={(event) => setPriority(event.target.value as TaskPriority)}
              className={FIELD}
            >
              <option value="high">{t("common:priority.high")}</option>
              <option value="medium">{t("common:priority.medium")}</option>
              <option value="low">{t("common:priority.low")}</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor={dueId} className="block text-xs font-medium text-muted">
              {t("common:labels.dueDate")}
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
              {t("modal.projectLabel")}
            </label>
            <select
              id={projectIdInput}
              name="projectId"
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
              className={FIELD}
            >
              <option value="">{t("modal.noProject")}</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label htmlFor={repeatId} className="block text-xs font-medium text-muted">
              {t("recurrence.label")}
            </label>
            <select
              id={repeatId}
              name="recurrenceRule"
              value={recurrenceRule}
              onChange={(event) => {
                const next = event.target.value as TaskRecurrenceRule;
                setRecurrenceRule(next);
                if (next === "none") setRecurrenceIntervalDraft("1");
              }}
              className={FIELD}
            >
              {RECURRENCE_RULES.map((rule) => (
                <option key={rule} value={rule}>
                  {t(`recurrence.${rule}`)}
                </option>
              ))}
            </select>
          </div>

          {recurrenceRule !== "none" && (
            <div className="space-y-1.5">
              <label htmlFor={intervalId} className="block text-xs font-medium text-muted">
                {t("recurrence.intervalLabel")}
              </label>
              <input
                id={intervalId}
                name="recurrenceInterval"
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_RECURRENCE_INTERVAL}
                value={recurrenceIntervalDraft}
                onChange={(event) => setRecurrenceIntervalDraft(event.target.value)}
                onBlur={() => {
                  const parsed = Number.parseInt(recurrenceIntervalDraft, 10);
                  const normalized = Number.isFinite(parsed)
                    ? Math.min(MAX_RECURRENCE_INTERVAL, Math.max(1, parsed))
                    : 1;
                  setRecurrenceIntervalDraft(String(normalized));
                }}
                className={FIELD}
              />
            </div>
          )}
        </div>

        {/* Tags */}
        <div className="space-y-1.5">
          <label htmlFor={tagInputId} className="block text-xs font-medium text-muted">
            {t("common:labels.tags")}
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
                  onClick={() => setTags((prev) => prev.filter((item) => item !== tag))}
                  aria-label={t("modal.removeTagAria", { tag })}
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
                placeholder={t("modal.tagPlaceholder")}
                className="h-7 min-w-[110px] flex-1 bg-transparent px-1 text-xs outline-none placeholder:text-muted"
              />
              {normalizeTag(tagDraft) && (
                <button
                  type="button"
                  onClick={() => addTag(tagDraft)}
                  className="inline-flex h-6 items-center gap-0.5 rounded bg-surface px-1.5 text-[11px] font-medium text-accent-fg hover:bg-indigo-500/10"
                >
                  <Plus className="size-3" aria-hidden="true" />
                  {t("common:actions.add")}
                </button>
              )}
            </div>
            <datalist id="task-modal-tags">
              {allTags
                .filter((tag) => !tags.includes(tag.name))
                .map((tag) => (
                  <option key={tag.id} value={tag.name} />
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
              <span className="text-xs text-rose-600 dark:text-rose-400">{t("modal.deleteConfirm")}</span>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleDelete()}
                className="h-9 rounded-lg bg-rose-600 px-3 text-xs font-medium text-white hover:bg-rose-700"
              >
                {t("common:actions.confirm")}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="h-9 rounded-lg border border-line px-2.5 text-xs"
              >
                {t("modal.keep")}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
            >
              <Trash2 className="size-3.5" aria-hidden="true" />
              <span>{t("common:actions.delete")}</span>
            </button>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 rounded-lg border border-line px-4 text-sm font-medium hover:border-accent"
            >
              {t("common:actions.cancel")}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-10 rounded-lg bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60"
            >
              {saving ? t("modal.saving") : t("modal.saveChanges")}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
