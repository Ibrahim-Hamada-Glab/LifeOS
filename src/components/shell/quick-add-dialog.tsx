"use client";

import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Modal } from "@/components/modal";
import { errorText } from "@/i18n/error-text";
import { APP_NAME } from "@/lib/brand";
import { apiFetch } from "@/lib/client-api";
import { MAX_TITLE } from "@/lib/limits";
import { useShell } from "./shell-context";

const FIELD = "h-10 w-full rounded-lg border border-line bg-bg px-3 text-sm";

const KINDS = {
  note: {
    headingKey: "quickAdd.noteHeading",
    actionKey: "quickAdd.noteAction",
    path: "/api/pages",
    doneKey: "quickAdd.noteDone",
  },
  task: {
    headingKey: "quickAdd.taskHeading",
    actionKey: "quickAdd.taskAction",
    path: "/api/tasks",
    doneKey: "quickAdd.taskDone",
  },
} as const;

export function QuickAddDialog({ kind, onClose }: { kind: keyof typeof KINDS; onClose: () => void }) {
  const { t } = useTranslation(["shell", "tasks", "common"]);
  const { notify, quickTaskDueDate } = useShell();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const { headingKey, actionKey, path, doneKey } = KINDS[kind];
  const heading = t(headingKey);
  const action = t(actionKey);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body =
      kind === "note"
        ? { title: form.get("title") }
        : {
            title: form.get("title"),
            dueDate: form.get("dueDate") || null,
            priority: form.get("priority"),
            recurrenceRule: form.get("recurrenceRule") || "none",
          };
    setSaving(true);
    try {
      await apiFetch(path, { method: "POST", body, forceRefresh: true });
      notify(t(doneKey));
      onClose();
    } catch (cause) {
      setError(errorText(t, cause, t("quickAdd.saveFailed", { app: APP_NAME })));
      setSaving(false);
    }
  }

  return (
    <Modal label={heading} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4 p-5">
        <h2 className="text-lg font-semibold">{heading}</h2>
        <label className="block space-y-1.5 text-sm">
          <span className="text-muted">{t("common:labels.title")}</span>
          <input name="title" required autoFocus maxLength={MAX_TITLE} dir="auto" autoComplete="off" className={FIELD} />
        </label>
        {kind === "task" && (
          <div className="grid gap-4 sm:grid-cols-3">
            <label className="space-y-1.5 text-sm">
              <span className="text-muted">{t("common:labels.dueDate")}</span>
              <input name="dueDate" type="date" defaultValue={quickTaskDueDate} className={FIELD} />
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="text-muted">{t("common:labels.priority")}</span>
              <select name="priority" defaultValue="medium" className={FIELD}>
                <option value="low">{t("common:priority.low")}</option>
                <option value="medium">{t("common:priority.medium")}</option>
                <option value="high">{t("common:priority.high")}</option>
              </select>
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="text-muted">{t("quickAdd.repeatLabel")}</span>
              <select name="recurrenceRule" defaultValue="none" className={FIELD}>
                <option value="none">{t("tasks:recurrence.none")}</option>
                <option value="daily">{t("tasks:recurrence.daily")}</option>
                <option value="weekly">{t("tasks:recurrence.weekly")}</option>
                <option value="monthly">{t("tasks:recurrence.monthly")}</option>
              </select>
            </label>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-400">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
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
            className="h-10 rounded-lg bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover disabled:opacity-60"
          >
            {action}
          </button>
        </div>
      </form>
    </Modal>
  );
}
