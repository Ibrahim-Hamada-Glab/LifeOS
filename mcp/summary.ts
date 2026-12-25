import { and, count, eq } from "drizzle-orm";
import { tasks, type TASK_STATUSES } from "@/db/schema";
import { addDays, todayLocal } from "@/lib/date";
import { getTodayFocusMinutes } from "@/services/focus";
import { listHabitLogs, listHabits } from "@/services/habits";
import { countUnprocessedInbox } from "@/services/inbox";
import { listJournalEntries } from "@/services/journal";
import { getProject, listProjects } from "@/services/projects";
import { getScope } from "@/services/scope";
import { listTasks } from "@/services/tasks";

type StatusCounts = Partial<Record<(typeof TASK_STATUSES)[number], number>>;

function toProgress({ todo = 0, in_progress: inProgress = 0, done = 0 }: StatusCounts = {}) {
  const total = todo + inProgress + done;
  return { total, todo, inProgress, done, percent: total === 0 ? 0 : Math.round((done / total) * 100) };
}

/** Counts tasks per project and status in SQL, for one project or for all. */
async function countTasks(projectId?: string) {
  const { db, own } = await getScope();
  const rows = await db
    .select({ projectId: tasks.projectId, status: tasks.status, count: count() })
    .from(tasks)
    .where(and(own(tasks), projectId ? eq(tasks.projectId, projectId) : undefined))
    .groupBy(tasks.projectId, tasks.status)
    .all();
  const byProject = new Map<string | null, StatusCounts>();
  for (const row of rows) byProject.set(row.projectId, { ...byProject.get(row.projectId), [row.status]: row.count });
  return byProject;
}

export async function getProjectProgress(projectId: string) {
  return { project: await getProject(projectId), progress: toProgress((await countTasks(projectId)).get(projectId)) };
}

export async function listProjectsWithProgress(filter?: Parameters<typeof listProjects>[0]) {
  const counts = await countTasks();
  return (await listProjects(filter)).map((project) => ({ ...project, progress: toProgress(counts.get(project.id)) }));
}

export async function listHabitsForDate(date: string) {
  const completed = new Set(
    (await listHabitLogs({ from: date, to: date }))
      .filter((log) => log.completed)
      .map((log) => log.habitId),
  );
  return (await listHabits()).map((habit) => ({ ...habit, completed: completed.has(habit.id) }));
}

export async function findJournalEntry(date: string) {
  return (await listJournalEntries({ from: date, to: date })).at(0) ?? null;
}

export async function getTodaySummary() {
  const date = todayLocal();
  const [
    overdueTasks,
    tasksDueToday,
    tasksInProgress,
    habits,
    journal,
    activeProjects,
    todayFocusMinutes,
    unprocessedInboxCount,
  ] = await Promise.all([
    listTasks({ dueTo: addDays(date, -1), open: true }),
    listTasks({ dueFrom: date, dueTo: date }),
    listTasks({ status: "in_progress" }),
    listHabitsForDate(date),
    findJournalEntry(date),
    listProjectsWithProgress({ status: "active" }),
    getTodayFocusMinutes(date),
    countUnprocessedInbox(),
  ]);
  return {
    date,
    overdueTasks,
    tasksDueToday,
    tasksInProgress,
    habits,
    journal,
    activeProjects,
    todayFocusMinutes,
    unprocessedInboxCount,
  };
}
