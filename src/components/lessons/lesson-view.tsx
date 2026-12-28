"use client";

import { ArrowLeft, Link2, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useShell } from "@/components/shell/shell-context";
import { LESSON_SANDBOX, lessonLink, lessonRawPath } from "@/lib/lesson";
import type { LessonSummary } from "@/services/lessons";
import { DeleteLessonModal } from "./delete-lesson-modal";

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
  const { t } = useTranslation("lessons");
  const router = useRouter();
  const { notify } = useShell();
  const [confirming, setConfirming] = useState(false);

  async function copyLink() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(lessonLink(slug));
      notify(t("linkCopied"));
    } catch {
      notify(t("copyFailed"));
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
          <button type="button" onClick={() => void copyLink()} className={BUTTON}>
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
        sandbox={LESSON_SANDBOX}
        className="min-h-[18rem] w-full flex-1 rounded-xl border border-line bg-surface"
      />

      {confirming && (
        <DeleteLessonModal
          lesson={lesson}
          onClose={() => setConfirming(false)}
          onDeleted={() => router.push(LESSONS_PATH)}
        />
      )}
    </div>
  );
}
