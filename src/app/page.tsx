import { Card, ItemList, PageHeader } from "@/components/section";
import { todayLocal } from "@/lib/date";
import { listHabits } from "@/services/habits";
import { listPages } from "@/services/pages";
import { listProjects } from "@/services/projects";
import { listTasks } from "@/services/tasks";

export default function DashboardPage() {
  const dueTasks = listTasks({ dueTo: todayLocal() }).filter((task) => task.status !== "done");
  const pinnedNotes = listPages().filter((page) => page.isFavorite);
  const activeProjects = listProjects().filter((project) => project.status === "active");

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Dashboard" description="What needs your attention today." />
      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Due today or overdue">
          <ItemList
            items={dueTasks.map((task) => ({ ...task, detail: task.dueDate }))}
            empty="Nothing due. Press Alt + T to add a task."
          />
        </Card>
        <Card title="Pinned notes">
          <ItemList items={pinnedNotes} empty="No pinned notes yet." />
        </Card>
        <Card title="Active projects">
          <ItemList
            items={activeProjects.map((project) => ({ ...project, detail: project.targetDate }))}
            empty="No active projects."
          />
        </Card>
        <Card title="Daily habits">
          <ItemList items={listHabits()} empty="No habits yet." />
        </Card>
      </div>
    </div>
  );
}
