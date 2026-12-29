"use client";

import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Modal } from "@/components/modal";
import { errorText } from "@/i18n/error-text";
import { useFormat } from "@/i18n/use-format";
import { apiFetch } from "@/lib/client-api";
import { todayLocal } from "@/lib/date";
import { MAX_FOCUS_MINUTES } from "@/lib/limits";
import type { WorkInsights } from "@/services/insights";
import { manualSessionTimes } from "./manual-time";

const FIELD = "h-10 w-full rounded-lg border border-line bg-bg px-3 text-sm text-fg outline-none focus:border-accent";
const LABEL = "block text-xs font-medium text-muted";
const DEFAULT_MINUTES = "30";

export function LogTimeModal({
  tasks,
  onSaved,
  onClose,
}: {
  tasks: WorkInsights["loggableTasks"];
  onSaved: (minutes: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation(["insights", "common"]);
  const { timeZone } = useFormat();
  const taskFieldId = useId();
  const dateFieldId = useId();
  const minutesFieldId = useId();
  const today = todayLocal(timeZone);

  const [taskId, setTaskId] = useState("");
  const [date, setDate] = useState(today);
  const [minutes, setMinutes] = useState(DEFAULT_MINUTES);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // The browser checks the date and minutes limits before this runs.
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const durationMinutes = Number(minutes);
    setSaving(true);
    setError("");
    try {
      await apiFetch("/api/focus", {
        method: "POST",
        body: {
          taskId: taskId || null,
          durationMinutes,
          mode: "focus",
          ...manualSessionTimes(date, durationMinutes, new Date(), timeZone),
        },
        forceRefresh: true,
      });
      onSaved(durationMinutes);
      onClose();
    } catch (cause) {
      setError(errorText(t, cause, t("logTimeForm.saveError")));
      setSaving(false);
    }
  }

  return (
    <Modal label={t("logTime")} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        <h2 className="text-lg font-semibold">{t("logTime")}</h2>

        <div className="space-y-1.5">
          <label htmlFor={taskFieldId} className={LABEL}>
            {t("logTimeForm.task")}
          </label>
          <select
            id={taskFieldId}
            autoFocus
            value={taskId}
            onChange={(event) => setTaskId(event.target.value)}
            className={FIELD}
          >
            <option value="">{t("noTask")}</option>
            {tasks.map((task) => (
              <option key={task.id} value={task.id} dir="auto">
                {task.title}
              </option>
            ))}
          </select>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor={dateFieldId} className={LABEL}>
              {t("logTimeForm.date")}
            </label>
            <input
              id={dateFieldId}
              type="date"
              required
              max={today}
              value={date}
              onChange={(event) => setDate(event.target.value)}
              className={FIELD}
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor={minutesFieldId} className={LABEL}>
              {t("logTimeForm.minutes", { max: MAX_FOCUS_MINUTES })}
            </label>
            <input
              id={minutesFieldId}
              type="number"
              required
              min={1}
              max={MAX_FOCUS_MINUTES}
              step={1}
              value={minutes}
              onChange={(event) => setMinutes(event.target.value)}
              className={FIELD}
            />
          </div>
        </div>

        {error && (
          <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 border-t border-line pt-3">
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
            {saving ? t("common:actions.saving") : t("common:actions.save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
