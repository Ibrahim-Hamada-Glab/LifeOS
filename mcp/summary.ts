import { count, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { tasks, type TASK_STATUSES } from "@/db/schema";
import { addDays, todayLocal } from "@/lib/date";
import { listHabitLogs, listHabits } from "@/services/habits";
import { listJournalEntries } from "@/services/journal";
import { getProject, listProjects } from "@/services/projects";
import { listTasks } from "@/services/tasks";

type StatusCounts = Partial<Record<(typeof TASK_STATUSES)[number], number>>;

function toProgress({ todo = 0, in_progress: inProgress = 0, done = 0 }: StatusCounts = {}) {
  const total = todo + inProgress + done;
  return { total, todo, inProgress, done, percent: total === 0 ? 0 : Math.round((done / total) * 100) };
}

/** Counts tasks per project and status in SQL, for one project or for all. */
function countTasks(projectId?: string) {
  const rows = getDb()
    .select({ projectId: tasks.projectId, status: tasks.status, count: count() })
    .from(tasks)
    .where(projectId ? eq(tasks.projectId, projectId) : undefined)
    .groupBy(tasks.projectId, tasks.status)
    .all();
  const byProject = new Map<string | null, StatusCounts>();
  for (const row of rows) byProject.set(row.projectId, { ...byProject.get(row.projectId), [row.status]: row.count });
  return byProject;
}

export function getProjectProgress(projectId: string) {
  return { project: getProject(projectId), progress: toProgress(countTasks(projectId).get(projectId)) };
}

export function listProjectsWithProgress(filter?: Parameters<typeof listProjects>[0]) {
  const counts = countTasks();
  return listProjects(filter).map((project) => ({ ...project, progress: toProgress(counts.get(project.id)) }));
}

export function listHabitsForDate(date: string) {
  const completed = new Set(
    listHabitLogs({ from: date, to: date })
      .filter((log) => log.completed)
      .map((log) => log.habitId),
  );
  return listHabits().map((habit) => ({ ...habit, completed: completed.has(habit.id) }));
}

export function findJournalEntry(date: string) {
  return listJournalEntries({ from: date, to: date }).at(0) ?? null;
}

export function getTodaySummary() {
  const date = todayLocal();
  return {
    date,
    overdueTasks: listTasks({ dueTo: addDays(date, -1), open: true }),
    tasksDueToday: listTasks({ dueFrom: date, dueTo: date }),
    tasksInProgress: listTasks({ status: "in_progress" }),
    habits: listHabitsForDate(date),
    journal: findJournalEntry(date),
    activeProjects: listProjectsWithProgress({ status: "active" }),
  };
}
