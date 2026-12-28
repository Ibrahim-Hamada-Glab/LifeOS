"use client";

import { Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Card, PageHeader } from "@/components/section";
import { useFormat } from "@/i18n/use-format";
import { lessonPath } from "@/lib/lesson";
import type { LessonSummary } from "@/services/lessons";
import { DeleteLessonModal } from "./delete-lesson-modal";

export function LessonsList({ lessons }: { lessons: LessonSummary[] }) {
  const { t } = useTranslation("lessons");
  const fmt = useFormat();
  const [items, setItems] = useState(lessons);
  const [deleteTarget, setDeleteTarget] = useState<LessonSummary | null>(null);

  useEffect(() => setItems(lessons), [lessons]);

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={t("title")} description={t("subtitle")} />
      <Card>
        {items.length === 0 ? (
          <p className="px-1 py-2 text-sm text-muted">
            <bdi>{t("empty")}</bdi>
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {items.map((lesson) => (
              <li key={lesson.slug} className="flex items-center gap-2 py-1">
                <Link
                  href={lessonPath(lesson.slug)}
                  className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-lg px-2 py-2 text-sm hover:bg-indigo-500/10"
                >
                  <span dir="auto" className="min-w-0 break-words font-medium">
                    {lesson.title}
                  </span>
                  <span className="text-xs text-muted">
                    {t("updated", { date: fmt.date(lesson.updatedAt, { dateStyle: "medium" }) })}
                  </span>
                </Link>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(lesson)}
                  aria-label={t("deleteLessonAria", { title: lesson.title })}
                  title={t("deleteLesson")}
                  className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {deleteTarget && (
        <DeleteLessonModal
          lesson={deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onDeleted={(slug) => {
            setItems((prev) => prev.filter((item) => item.slug !== slug));
            setDeleteTarget(null);
          }}
        />
      )}
    </div>
  );
}
