import { DashboardClient } from "@/components/dashboard/dashboard-client";
import { todayLocal } from "@/lib/date";
import { listHabitLogs, listHabits } from "@/services/habits";
import { listPages } from "@/services/pages";
import { listProjects } from "@/services/projects";
import { listTasks } from "@/services/tasks";

function greetingForHour(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export default function DashboardPage() {
  const today = todayLocal();
  const initialGreeting = greetingForHour(new Date().getHours());
  const tasks = listTasks();
  const habits = listHabits();
  const habitLogs = listHabitLogs();
  const projects = listProjects();
  const notes = listPages();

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
