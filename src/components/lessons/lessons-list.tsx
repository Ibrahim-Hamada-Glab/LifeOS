"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";
import { Card, PageHeader } from "@/components/section";
import { useFormat } from "@/i18n/use-format";
import { lessonPath } from "@/lib/lesson";
import type { LessonSummary } from "@/services/lessons";

export function LessonsList({ lessons }: { lessons: LessonSummary[] }) {
  const { t } = useTranslation("lessons");
  const fmt = useFormat();

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title={t("title")} description={t("subtitle")} />
      <Card>
        {lessons.length === 0 ? (
          <p className="px-1 py-2 text-sm text-muted">
            <bdi>{t("empty")}</bdi>
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {lessons.map(({ slug, title, updatedAt }) => (
              <li key={slug}>
                <Link
                  href={lessonPath(slug)}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-lg px-2 py-3 text-sm hover:bg-indigo-500/10"
                >
                  <span dir="auto" className="min-w-0 break-words font-medium">
                    {title}
                  </span>
                  <span className="text-xs text-muted">
                    {t("updated", { date: fmt.date(updatedAt, { dateStyle: "medium" }) })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
