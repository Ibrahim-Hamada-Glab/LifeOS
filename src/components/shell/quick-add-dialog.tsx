"use client";

import { usePathname } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Modal } from "@/components/modal";
import { ApiError, apiFetch } from "@/lib/client-api";
import { MAX_TITLE } from "@/lib/limits";
import { defaultDueDate } from "./quick-task";
import { useShell } from "./shell-context";

const FIELD = "h-10 w-full rounded-lg border border-line bg-bg px-3 text-sm";

const KINDS = {
  note: { heading: "New note", action: "Create note", path: "/api/pages", done: "Note created" },
  task: { heading: "Quick task", action: "Add task", path: "/api/tasks", done: "Task added" },
};

export function QuickAddDialog({ kind, onClose }: { kind: keyof typeof KINDS; onClose: () => void }) {
  const { notify } = useShell();
  const pathname = usePathname();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const { heading, action, path, done } = KINDS[kind];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body =
      kind === "note"
        ? { title: form.get("title") }
        : { title: form.get("title"), dueDate: form.get("dueDate") || null, priority: form.get("priority") };
    setSaving(true);
    try {
      await apiFetch(path, { method: "POST", body, forceRefresh: true });
      notify(done);
      onClose();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Could not save. Check that LifeOS is still running.");
      setSaving(false);
    }
  }

  return (
    <Modal label={heading} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4 p-5">
        <h2 className="text-lg font-semibold">{heading}</h2>
        <label className="block space-y-1.5 text-sm">
          <span className="text-muted">Title</span>
          <input name="title" required autoFocus maxLength={MAX_TITLE} dir="auto" autoComplete="off" className={FIELD} />
        </label>
        {kind === "task" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1.5 text-sm">
              <span className="text-muted">Due date</span>
              <input name="dueDate" type="date" defaultValue={defaultDueDate(pathname)} className={FIELD} />
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="text-muted">Priority</span>
              <select name="priority" defaultValue="medium" className={FIELD}>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </label>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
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
            {action}
          </button>
        </div>
      </form>
    </Modal>
  );
}
