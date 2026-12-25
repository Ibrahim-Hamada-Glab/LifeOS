"use client";

import { Trash2, X } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { ACCENT_SWATCHES, DEFAULT_ACCENT } from "@/components/dashboard/ui-utils";
import { Modal } from "@/components/modal";
import { errorText } from "@/i18n/error-text";

export type HabitItem = {
  id: string;
  title: string;
  icon: string | null;
  color: string;
  createdAt: string;
};

const HABIT_EMOJIS = ["💧", "📖", "🏃", "🧘", "✍️", "💪", "🥗", "😴", "🧠", "🎸", "🌿", "☀️"];

export function HabitModal({
  habit,
  onSave,
  onDelete,
  onClose,
}: {
  habit: HabitItem | null;
  onSave: (input: { title: string; icon: string | null; color: string }, existingId?: string) => Promise<void>;
  onDelete?: (id: string) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation(["habits", "common"]);
  const titleId = useId();
  const customIconId = useId();
  const colorId = useId();

  const [title, setTitle] = useState(habit?.title ?? "");
  const [icon, setIcon] = useState(habit?.icon ?? "✨");
  const [color, setColor] = useState(habit?.color ?? DEFAULT_ACCENT);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setError(t("modal.nameRequired"));
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onSave(
        {
          title: trimmed,
          icon: icon.trim() ? icon.trim() : null,
          color: /^#[0-9a-f]{6}$/i.test(color) ? color : DEFAULT_ACCENT,
        },
        habit?.id,
      );
      onClose();
    } catch (cause) {
      setError(errorText(t, cause, t("modal.saveError")));
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!habit || !onDelete) return;
    setSaving(true);
    try {
      await onDelete(habit.id);
      onClose();
    } catch (cause) {
      setError(errorText(t, cause, t("modal.deleteError")));
      setSaving(false);
    }
  }

  return (
    <Modal label={habit ? t("modal.editLabel") : t("modal.newLabel")} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{habit ? t("modal.editHeading") : t("modal.newHeading")}</h2>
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
            {t("modal.nameLabel")}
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
            placeholder={t("modal.namePlaceholder")}
            className="h-10 w-full rounded-lg border border-line bg-bg px-3 text-sm outline-none focus:border-accent"
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor={customIconId} className="text-xs font-medium text-muted">
              {t("modal.iconLabel")}
            </label>
            <input
              id={customIconId}
              type="text"
              dir="auto"
              maxLength={8}
              value={icon}
              onChange={(event) => setIcon(event.target.value)}
              placeholder={t("modal.emojiPlaceholder")}
              className="h-7 w-20 rounded-md border border-line bg-bg px-2 text-center text-sm"
            />
          </div>
          <div className="grid grid-cols-6 gap-1.5">
            {HABIT_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => setIcon(emoji)}
                aria-pressed={icon === emoji}
                className={`grid h-9 place-items-center rounded-lg border text-lg transition-colors ${
                  icon === emoji
                    ? "border-accent bg-indigo-500/15"
                    : "border-line bg-bg hover:border-accent/50"
                }`}
              >
                {emoji}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor={colorId} className="text-xs font-medium text-muted">
              {t("modal.colorLabel")}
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
            {ACCENT_SWATCHES.map((swatch) => (
              <button
                key={swatch}
                type="button"
                onClick={() => setColor(swatch)}
                aria-label={t("modal.selectColorAria", { color: swatch })}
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
          {habit && onDelete ? (
            confirmDelete ? (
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
              {t("common:actions.cancel")}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-10 rounded-lg bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60"
            >
              {saving ? t("modal.saving") : habit ? t("modal.saveChanges") : t("modal.createHabit")}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
