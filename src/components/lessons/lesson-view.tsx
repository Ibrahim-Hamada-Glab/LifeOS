"use client";

import { ArrowLeft, Link2, Maximize2, Minimize2, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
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

/**
 * The sandboxed lesson, on the page or filling the window. Both use the same elements,
 * because moving the iframe in the page would restart the lesson.
 */
function LessonFrame({ lesson, full, onExit }: { lesson: LessonSummary; full: boolean; onExit: () => void }) {
  const { slug, title, updatedAt } = lesson;
  const { t } = useTranslation("lessons");
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!full) return;
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, [full]);

  return (
    <dialog
      ref={ref}
      role={full ? undefined : "none"}
      aria-label={full ? title : undefined}
      onCancel={(event) => {
        event.preventDefault();
        onExit();
      }}
      className={`flex max-h-none max-w-none flex-col text-fg ${
        full ? "fixed inset-0 h-dvh w-full bg-bg" : "static min-h-[18rem] w-full flex-1 bg-transparent"
      }`}
    >
      {/* Always visible, so a lesson can never pass for LifeOS itself. */}
      {full && (
        <div className="flex items-center gap-4 border-b border-line px-4 py-2">
          <p dir="auto" className="min-w-0 flex-1 truncate text-sm font-medium">
            {title}
          </p>
          <p className="hidden text-xs text-muted md:block">{t("safetyHint")}</p>
          <button type="button" onClick={onExit} className={`${BUTTON} shrink-0`}>
            <Minimize2 className="size-4" aria-hidden="true" />
            {t("exitFullView")}
          </button>
        </div>
      )}
      {/* Never add allow-same-origin: the lesson could then use the LifeOS login and read everything.
          The key loads the lesson again after an agent updates it. */}
      <iframe
        key={updatedAt}
        src={lessonRawPath(slug)}
        title={t("frameTitle", { title })}
        sandbox={LESSON_SANDBOX}
        className={`min-h-0 w-full flex-1 bg-surface ${full ? "" : "rounded-xl border border-line"}`}
      />
    </dialog>
  );
}

export function LessonView({ lesson }: { lesson: LessonSummary }) {
  const { slug, title } = lesson;
  const { t } = useTranslation("lessons");
  const router = useRouter();
  const { notify } = useShell();
  const [confirming, setConfirming] = useState(false);
  const [full, setFull] = useState(false);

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
          <button type="button" onClick={() => setFull(true)} className={BUTTON}>
            <Maximize2 className="size-4" aria-hidden="true" />
            {t("fullView")}
          </button>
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
      <LessonFrame lesson={lesson} full={full} onExit={() => setFull(false)} />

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
