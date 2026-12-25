import { addDays, todayLocal } from "@/lib/date";
import { listHabitLogs, listHabits } from "@/services/habits";
import { listJournalEntries } from "@/services/journal";
import { getProject, listProjects } from "@/services/projects";
import { listTasks } from "@/services/tasks";

type Task = ReturnType<typeof listTasks>[number];

function progressOf(tasks: Task[]) {
  const count = (status: Task["status"]) => tasks.filter((task) => task.status === status).length;
  const done = count("done");
  return {
    total: tasks.length,
    todo: count("todo"),
    inProgress: count("in_progress"),
    done,
    percent: tasks.length === 0 ? 0 : Math.round((done / tasks.length) * 100),
  };
}

export function getProjectProgress(projectId: string) {
  return { project: getProject(projectId), progress: progressOf(listTasks({ projectId })) };
}

export function listProjectsWithProgress() {
  const tasksByProject = new Map<string | null, Task[]>();
  for (const task of listTasks()) {
    const group = tasksByProject.get(task.projectId);
    if (group) group.push(task);
    else tasksByProject.set(task.projectId, [task]);
  }
  return listProjects().map((project) => ({ ...project, progress: progressOf(tasksByProject.get(project.id) ?? []) }));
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
  const isOpen = (task: Task) => task.status !== "done";
  return {
    date,
    overdueTasks: listTasks({ dueTo: addDays(date, -1) }).filter(isOpen),
    tasksDueToday: listTasks({ dueFrom: date, dueTo: date }),
    tasksInProgress: listTasks({ status: "in_progress" }),
    habits: listHabitsForDate(date),
    journal: findJournalEntry(date),
    activeProjects: listProjectsWithProgress().filter((project) => project.status === "active"),
  };
}
