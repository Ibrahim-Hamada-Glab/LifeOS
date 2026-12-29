"use client";

import { ExternalLink, GitPullRequest } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useFormat } from "@/i18n/use-format";
import type { PullRequestView } from "@/services/integrations/pull-requests";

/** Active Azure DevOps pull requests waiting on the owner's review. Hidden when empty or for guests. */
export function PullRequestsSection({
  pullRequests,
  variant = "dashboard",
}: {
  pullRequests: PullRequestView[] | null;
  variant?: "dashboard" | "tasks";
}) {
  const { t } = useTranslation("common");
  const fmt = useFormat();

  if (!pullRequests || pullRequests.length === 0) return null;

  const isTasks = variant === "tasks";

  return (
    <section
      className={
        isTasks
          ? "rounded-2xl border border-line bg-surface p-4"
          : "flex min-w-0 flex-col border-t-2 border-line pt-4"
      }
    >
      <div className="mb-2 flex items-center gap-2">
        <GitPullRequest className={isTasks ? "size-4 text-accent-fg" : "size-5 text-accent-fg"} aria-hidden="true" />
        <h2 className={isTasks ? "text-base font-semibold text-fg" : "area-title text-2xl font-bold"}>
          {t("pullRequests.title")}
        </h2>
        <span className="rounded-full bg-bg px-2 py-0.5 text-xs font-medium text-muted">
          <bdi>{pullRequests.length}</bdi>
        </span>
      </div>

      <ul className="divide-y divide-line">
        {pullRequests.map((pr) => (
          <li key={pr.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <div className="min-w-0 flex-1 basis-48">
              <a
                href={pr.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t("pullRequests.openAria", { number: pr.number })}
                className="group inline-flex max-w-full items-baseline gap-1.5 text-sm font-medium text-fg hover:text-accent-fg"
              >
                <span className="shrink-0 font-mono text-xs text-muted group-hover:text-accent-fg" dir="ltr">
                  #{pr.number}
                </span>
                <span className="truncate" dir="auto">
                  {pr.title}
                </span>
                <ExternalLink className="size-3 shrink-0 self-center text-muted group-hover:text-accent-fg" aria-hidden="true" />
              </a>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
                <span dir="auto">{pr.repository}</span>
                {pr.author && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span dir="auto">{pr.author}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <time dateTime={pr.createdAt}>
                  <bdi>{fmt.date(pr.createdAt, { month: "short", day: "numeric" })}</bdi>
                </time>
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
