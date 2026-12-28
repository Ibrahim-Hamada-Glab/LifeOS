"use client";

import { useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Modal } from "@/components/modal";
import { useShell } from "@/components/shell/shell-context";
import { errorText } from "@/i18n/error-text";
import { apiFetch } from "@/lib/client-api";
import type { LessonSummary } from "@/services/lessons";

const CANCEL_BUTTON =
  "inline-flex h-10 items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-medium hover:border-accent disabled:opacity-60";

export function DeleteLessonModal({
  lesson,
  onClose,
  onDeleted,
}: {
  lesson: Pick<LessonSummary, "slug" | "title">;
  onClose: () => void;
  onDeleted: (slug: string) => void;
}) {
  const { t } = useTranslation(["lessons", "common"]);
  const { notify } = useShell();
  const [deleting, setDeleting] = useState(false);

  const close = () => {
    if (!deleting) onClose();
  };

  async function confirmDelete() {
    setDeleting(true);
    try {
      await apiFetch(`/api/lessons/${lesson.slug}`, { method: "DELETE" });
      onDeleted(lesson.slug);
    } catch (cause) {
      notify(errorText(t, cause, t("deleteFailed")));
      setDeleting(false);
      onClose();
    }
  }

  return (
    <Modal label={t("deleteLesson")} onClose={close}>
      <div className="space-y-4 p-5">
        <h2 className="text-lg font-semibold">{t("deleteHeading")}</h2>
        <p className="text-sm text-muted">
          <Trans
            i18nKey="deleteConfirm"
            ns="lessons"
            values={{ title: lesson.title }}
            components={{ title: <strong className="text-fg" dir="auto" /> }}
          />
        </p>
        <div className="flex justify-end gap-2">
          <button type="button" disabled={deleting} onClick={close} className={CANCEL_BUTTON}>
            {t("common:actions.cancel")}
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={() => void confirmDelete()}
            className="h-10 rounded-lg bg-rose-600 px-4 text-sm font-medium text-white hover:bg-rose-700 disabled:opacity-60"
          >
            {deleting ? t("common:actions.deleting") : t("deleteLesson")}
          </button>
        </div>
      </div>
    </Modal>
  );
}
