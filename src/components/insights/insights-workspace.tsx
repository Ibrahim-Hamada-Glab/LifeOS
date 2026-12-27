"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFocusTimer } from "@/components/focus/focus-context";
import { formatFocusDuration } from "@/components/focus/format-duration";
import { Card, PageHeader } from "@/components/section";
import { useShell } from "@/components/shell/shell-context";
import { useFormat } from "@/i18n/use-format";
import type { ProjectTime, WorkInsights } from "@/services/insights";
import { LogTimeModal, type LogTimeTask } from "./log-time-modal";

const percentOf = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

function Stat({ label, value, comparison }: { label: string; value: string; comparison: string | null }) {
  return (
    <Card title={label}>
      <p className="px-1 text-3xl font-semibold tracking-tight">
        <bdi>{value}</bdi>
      </p>
      {comparison && (
        <p className="mt-1 px-1 text-sm text-muted">
          <bdi>{comparison}</bdi>
        </p>
      )}
    </Card>
  );
}

function Empty({ children }: { children: string }) {
  return (
    <p className="px-1 py-2 text-sm text-muted">
      <bdi>{children}</bdi>
    </p>
  );
}

function Dot({ color }: { color?: string }) {
  return (
    <span
      aria-hidden="true"
      className="size-2.5 shrink-0 rounded-full bg-muted"
      style={color ? { backgroundColor: color } : undefined}
    />
  );
}

export function InsightsWorkspace({ insights, tasks }: { insights: WorkInsights; tasks: LogTimeTask[] }) {
  const { t } = useTranslation(["insights", "focus"]);
  const fmt = useFormat();
  const router = useRouter();
  const { notify } = useShell();
  const { lastCompletedFocus } = useFocusTimer();
  const [logging, setLogging] = useState(false);

  // A timer that finishes while this page is open changes every number on it.
  const finishedSeq = lastCompletedFocus?.seq ?? 0;
  const seenSeqRef = useRef(finishedSeq);
  useEffect(() => {
    if (finishedSeq <= seenSeqRef.current) return;
    seenSeqRef.current = finishedSeq;
    router.refresh();
  }, [finishedSeq, router]);

  const { days, current, previous, projectTime, completedTasks, neglectedProjects } = insights;
  const duration = (minutes: number) => formatFocusDuration(t, minutes);
  const busiestDay = Math.max(...days.map((day) => day.minutes));

  /** Null when there is nothing to compare with. */
  function compare(now: number, before: number, format: (value: number) => string): string | null {
    if (before === 0) return null;
    if (now === before) return t("compare.same");
    const difference = format(Math.abs(now - before));
    return now > before ? t("compare.more", { difference }) : t("compare.less", { difference });
  }

  function weekday(isoDate: string): string {
    const [year, month, day] = isoDate.split("-").map(Number);
    return fmt.date(new Date(year, month - 1, day), { weekday: "short" });
  }

  const nameOf = ({ id, project }: ProjectTime) => project?.title ?? t(id === "noTask" ? "noTask" : "noProject");

  return (
    <div className="mx-auto max-w-6xl">
      <div className="flex flex-wrap items-start justify-between gap-x-4">
        <PageHeader title={t("title")} description={t("subtitle")} />
        <button
          type="button"
          onClick={() => setLogging(true)}
          className="mb-6 inline-flex h-10 items-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover"
        >
          <Plus className="size-4" aria-hidden="true" />
          {t("logTime")}
        </button>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Stat
          label={t("focusTime")}
          value={duration(current.minutes)}
          comparison={compare(current.minutes, previous.minutes, duration)}
        />
        <Stat
          label={t("tasksCompleted")}
          value={String(current.completedTasks)}
          comparison={compare(current.completedTasks, previous.completedTasks, String)}
        />

        <Card title={t("timePerDay")}>
          {current.minutes === 0 ? (
            <Empty>{t("noTime")}</Empty>
          ) : (
            <ol className="flex h-48 gap-2 px-1">
              {days.map((day) => (
                <li key={day.date} className="flex min-w-0 flex-1 flex-col items-center text-xs text-muted">
                  <div className="flex w-full flex-1 flex-col items-center justify-end border-b border-line">
                    {day.minutes > 0 && (
                      <>
                        <span className="mb-1 whitespace-nowrap text-fg">
                          <bdi>{duration(day.minutes)}</bdi>
                        </span>
                        {/* Leaves room above the tallest bar for its label. */}
                        <div
                          aria-hidden="true"
                          className="min-h-0.5 w-full max-w-6 rounded-t bg-accent forced-colors:bg-[CanvasText]"
                          style={{ height: `${percentOf(day.minutes, busiestDay) * 0.85}%` }}
                        />
                      </>
                    )}
                    {day.minutes === 0 && <span className="sr-only">{duration(0)}</span>}
                  </div>
                  <span className="mt-1.5">{weekday(day.date)}</span>
                  <span>{fmt.shortDate(day.date)}</span>
                </li>
              ))}
            </ol>
          )}
        </Card>

        <Card title={t("timePerProject")}>
          {projectTime.length === 0 ? (
            <Empty>{t("noTime")}</Empty>
          ) : (
            <ul className="space-y-3 px-1 py-1">
              {projectTime.map((entry) => {
                const percent = percentOf(entry.minutes, current.minutes);
                return (
                  <li key={entry.id} className="text-sm">
                    <div className="flex items-center gap-2">
                      <Dot color={entry.project?.color} />
                      <span className="truncate" dir="auto">
                        {nameOf(entry)}
                      </span>
                      <span className="ms-auto shrink-0 text-xs text-muted">
                        <bdi>{t("timeShare", { duration: duration(entry.minutes), percent })}</bdi>
                      </span>
                    </div>
                    <div aria-hidden="true" className="mt-1.5 h-1.5 rounded-full bg-line">
                      <div
                        className="h-full rounded-full bg-accent forced-colors:bg-[CanvasText]"
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card title={t("completedTasks")}>
          {completedTasks.length === 0 ? (
            <Empty>{t("noCompletedTasks")}</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {completedTasks.map((task) => (
                <li key={task.id} className="flex items-center gap-3 px-1 py-2.5 text-sm">
                  <div className="min-w-0">
                    <Link
                      href={`/tasks?id=${encodeURIComponent(task.id)}`}
                      className="block truncate hover:underline"
                      dir="auto"
                    >
                      {task.title}
                    </Link>
                    {task.projectTitle && (
                      <p className="truncate text-xs text-muted" dir="auto">
                        {task.projectTitle}
                      </p>
                    )}
                  </div>
                  {task.completedAt && (
                    <span className="ms-auto shrink-0 text-xs text-muted">
                      {fmt.date(task.completedAt, { month: "short", day: "numeric" })}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {current.completedTasks > completedTasks.length && (
            <p className="px-1 pt-2 text-xs text-muted">
              <bdi>{t("latestOnly", { shown: completedTasks.length, total: current.completedTasks })}</bdi>
            </p>
          )}
        </Card>

        <Card title={t("neglected")}>
          {neglectedProjects.length === 0 ? (
            <Empty>{t("noNeglected")}</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {neglectedProjects.map((project) => (
                <li key={project.id} className="flex items-center gap-3 px-1 py-2.5 text-sm">
                  <Dot color={project.color} />
                  <Link
                    href={`/projects?id=${encodeURIComponent(project.id)}`}
                    className="truncate hover:underline"
                    dir="auto"
                  >
                    {project.title}
                  </Link>
                  <span className="ms-auto shrink-0 text-xs text-muted">
                    <bdi>{t("openTasks", { count: project.openTasks })}</bdi>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {logging && (
        <LogTimeModal
          tasks={tasks}
          onSaved={(minutes) => notify(t("logTimeForm.saved", { duration: duration(minutes) }))}
          onClose={() => setLogging(false)}
        />
      )}
    </div>
  );
}
