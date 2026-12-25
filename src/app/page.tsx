import { DashboardClient } from "@/components/dashboard/dashboard-client";
import { greetingForHour } from "@/components/dashboard/ui-utils";
import { todayLocal } from "@/lib/date";
import { listHabitLogs, listHabits } from "@/services/habits";
import { listPages } from "@/services/pages";
import { listProjects } from "@/services/projects";
import { listTasks } from "@/services/tasks";

export default function DashboardPage() {
  const today = todayLocal();
  const initialGreeting = greetingForHour(new Date().getHours());

  // Project only the columns needed by the Dashboard to minimize SSR serialization payload
  const tasks = listTasks().map(({ id, title, status, priority, dueDate, projectId, order }) => ({
    id,
    title,
    status,
    priority,
    dueDate,
    projectId,
    order,
  }));
  const habits = listHabits().map(({ id, title, icon, color }) => ({ id, title, icon, color }));
  const habitLogs = listHabitLogs().map(({ habitId, date, completed }) => ({ habitId, date, completed }));
  const projects = listProjects().map(({ id, title, color, status, targetDate }) => ({
    id,
    title,
    color,
    status,
    targetDate,
  }));
  const notes = listPages().map(({ id, title, icon, tags, isFavorite, updatedAt }) => ({
    id,
    title,
    icon,
    tags,
    isFavorite,
    updatedAt,
  }));

  return (
    <DashboardClient
      today={today}
      initialGreeting={initialGreeting}
      initialTasks={tasks}
      initialHabits={habits}
      initialHabitLogs={habitLogs}
      initialProjects={projects}
      initialNotes={notes}
    />
  );
}
