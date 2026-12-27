import { and, asc, count, desc, eq, gte, lt, ne, or, sql } from "drizzle-orm";
import { focusSessions, projects, tasks } from "@/db/schema";
import { addDays, localDayRangeUtc, toDateInTimeZone, todayLocal } from "@/lib/date";
import { getScope } from "./scope";

export const INSIGHTS_DAYS = 7;
const COMPLETED_TASKS_LIMIT = 20;

/** Focus time without a project: on a task that has none, or on no task at all (including deleted tasks). */
export type UnassignedTime = "noProject" | "noTask";

export type ProjectTime = {
  id: string | UnassignedTime;
  /** Null for time that belongs to no project. */
  project: { title: string; color: string } | null;
  minutes: number;
};

type PeriodTotals = { minutes: number; completedTasks: number };

export type WorkInsights = {
  days: { date: string; minutes: number }[];
  current: PeriodTotals;
  previous: PeriodTotals;
  /** Most time first. */
  projectTime: ProjectTime[];
  /** Newest first, at most COMPLETED_TASKS_LIMIT. */
  completedTasks: { id: string; title: string; completedAt: string | null; projectTitle: string | null }[];
  /** Active projects with open tasks but no focus time in the current period. */
  neglectedProjects: { id: string; title: string; color: string; openTasks: number }[];
  /** Every task time can be logged on: the open ones, then all those completed in the current period. */
  loggableTasks: { id: string; title: string }[];
};

/** What was worked on in the 7 local days ending on a date, next to the 7 days before them. */
export async function getWorkInsights(date: string = todayLocal()): Promise<WorkInsights> {
  const { db, own } = await getScope();
  const firstDay = addDays(date, 1 - INSIGHTS_DAYS);
  const start = localDayRangeUtc(firstDay).startIso;
  const previousStart = localDayRangeUtc(addDays(firstDay, -INSIGHTS_DAYS)).startIso;
  const end = localDayRangeUtc(date).endIso;

  const [sessions, [completed], completedTasks, openProjects, loggableTasks] = await db.batch([
    db
      .select({
        completedAt: focusSessions.completedAt,
        minutes: focusSessions.durationMinutes,
        taskId: focusSessions.taskId,
        projectId: projects.id,
        projectTitle: projects.title,
        projectColor: projects.color,
      })
      .from(focusSessions)
      .leftJoin(tasks, and(eq(focusSessions.taskId, tasks.id), own(tasks)))
      .leftJoin(projects, and(eq(tasks.projectId, projects.id), own(projects)))
      .where(
        and(
          own(focusSessions),
          eq(focusSessions.mode, "focus"),
          gte(focusSessions.completedAt, previousStart),
          lt(focusSessions.completedAt, end),
        ),
      ),
    db
      .select({
        current: sql<number>`COALESCE(SUM(${tasks.completedAt} >= ${start}), 0)`,
        previous: sql<number>`COALESCE(SUM(${tasks.completedAt} < ${start}), 0)`,
      })
      .from(tasks)
      .where(and(own(tasks), gte(tasks.completedAt, previousStart), lt(tasks.completedAt, end))),
    db
      .select({ id: tasks.id, title: tasks.title, completedAt: tasks.completedAt, projectTitle: projects.title })
      .from(tasks)
      .leftJoin(projects, and(eq(tasks.projectId, projects.id), own(projects)))
      .where(and(own(tasks), gte(tasks.completedAt, start), lt(tasks.completedAt, end)))
      .orderBy(desc(tasks.completedAt), desc(tasks.id))
      .limit(COMPLETED_TASKS_LIMIT),
    db
      .select({ id: projects.id, title: projects.title, color: projects.color, openTasks: count() })
      .from(projects)
      .innerJoin(tasks, and(eq(tasks.projectId, projects.id), own(tasks), ne(tasks.status, "done")))
      .where(and(own(projects), eq(projects.status, "active")))
      .groupBy(projects.id)
      .orderBy(desc(count()), projects.title),
    db
      .select({ id: tasks.id, title: tasks.title })
      .from(tasks)
      .where(and(own(tasks), or(ne(tasks.status, "done"), and(gte(tasks.completedAt, start), lt(tasks.completedAt, end)))))
      .orderBy(sql`${tasks.status} = 'done'`, asc(tasks.order), asc(tasks.createdAt), asc(tasks.id)),
  ]);

  const minutesByDay = new Map<string, number>();
  for (let day = 0; day < INSIGHTS_DAYS; day += 1) minutesByDay.set(addDays(firstDay, day), 0);
  const timeByProject = new Map<string, ProjectTime>();
  let currentMinutes = 0;
  let previousMinutes = 0;

  for (const session of sessions) {
    if (session.completedAt < start) {
      previousMinutes += session.minutes;
      continue;
    }
    currentMinutes += session.minutes;
    const day = toDateInTimeZone(new Date(session.completedAt));
    minutesByDay.set(day, (minutesByDay.get(day) ?? 0) + session.minutes);

    const id = session.projectId ?? (session.taskId ? "noProject" : "noTask");
    const entry = timeByProject.get(id);
    if (entry) {
      entry.minutes += session.minutes;
    } else {
      const { projectTitle: title, projectColor: color } = session;
      const project = title !== null && color !== null ? { title, color } : null;
      timeByProject.set(id, { id, project, minutes: session.minutes });
    }
  }

  return {
    days: Array.from(minutesByDay, ([day, minutes]) => ({ date: day, minutes })),
    current: { minutes: currentMinutes, completedTasks: Number(completed?.current ?? 0) },
    previous: { minutes: previousMinutes, completedTasks: Number(completed?.previous ?? 0) },
    projectTime: [...timeByProject.values()].sort((a, b) => b.minutes - a.minutes),
    completedTasks,
    neglectedProjects: openProjects.filter((project) => !timeByProject.has(project.id)),
    loggableTasks,
  };
}
