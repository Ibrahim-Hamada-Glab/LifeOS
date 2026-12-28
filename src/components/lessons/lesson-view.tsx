"use client";

import { ArrowLeft, Link2, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Modal } from "@/components/modal";
import { useShell } from "@/components/shell/shell-context";
import { errorText } from "@/i18n/error-text";
import { apiFetch } from "@/lib/client-api";
import { lessonLink, lessonRawPath } from "@/lib/lesson";
import type { LessonSummary } from "@/services/lessons";

const LESSONS_PATH = "/lessons";
const BUTTON =
  "inline-flex h-10 items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-medium hover:border-accent";

function BackLink() {
  const { t } = useTranslation("lessons");
  return (
    <Link href={LESSONS_PATH} className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
      <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
      {t("allLessons")}
    </Link>
  );
}

export function LessonMissing() {
  const { t } = useTranslation("lessons");
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <BackLink />
      <p className="rounded-xl border border-line bg-surface p-5 text-sm text-muted">{t("notFound")}</p>
    </div>
  );
}

export function LessonView({ lesson }: { lesson: LessonSummary }) {
  const { slug, title, updatedAt } = lesson;
  const { t } = useTranslation(["lessons", "common"]);
  const router = useRouter();
  const { notify } = useShell();
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const copyLink = () =>
    navigator.clipboard.writeText(lessonLink(slug)).then(
      () => notify(t("linkCopied")),
      () => notify(t("copyFailed")),
    );

  async function deleteThisLesson() {
    setDeleting(true);
    try {
      await apiFetch(`/api/lessons/${slug}`, { method: "DELETE" });
      router.push(LESSONS_PATH);
    } catch (cause) {
      notify(errorText(t, cause, t("deleteFailed")));
      setDeleting(false);
      setConfirming(false);
    }
  }

  return (
    <div className="mx-auto flex h-full max-w-7xl flex-col gap-3">
      <BackLink />
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h1 dir="auto" className="min-w-0 break-words text-2xl font-semibold tracking-tight">
          {title}
        </h1>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={copyLink} className={BUTTON}>
            <Link2 className="size-4" aria-hidden="true" />
            {t("copyLink")}
          </button>
          <button type="button" onClick={() => setConfirming(true)} className={BUTTON}>
            <Trash2 className="size-4" aria-hidden="true" />
            {t("deleteLesson")}
          </button>
        </div>
      </div>
      <p className="text-xs text-muted">{t("safetyHint")}</p>
      {/* Never add allow-same-origin: the lesson could then use the LifeOS login and read everything.
          The key loads the lesson again after an agent updates it. */}
      <iframe
        key={updatedAt}
        src={lessonRawPath(slug)}
        title={t("frameTitle", { title })}
        sandbox="allow-scripts"
        className="min-h-[32rem] w-full flex-1 rounded-xl border border-line bg-surface"
      />

      {confirming && (
        <Modal label={t("deleteLesson")} onClose={() => setConfirming(false)}>
          <div className="space-y-4 p-5">
            <h2 className="text-lg font-semibold">{t("deleteHeading")}</h2>
            <p className="text-sm text-muted">
              <Trans
                i18nKey="deleteConfirm"
                ns="lessons"
                values={{ title }}
                components={{ title: <strong className="text-fg" dir="auto" /> }}
              />
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setConfirming(false)} className={BUTTON}>
                {t("common:actions.cancel")}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void deleteThisLesson()}
                className="h-10 rounded-lg bg-rose-600 px-4 text-sm font-medium text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {deleting ? t("common:actions.deleting") : t("deleteLesson")}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
