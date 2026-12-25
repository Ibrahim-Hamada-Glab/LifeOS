import type { Metadata } from "next";
import { TasksWorkspace } from "@/components/tasks/tasks-workspace";
import { todayLocal } from "@/lib/date";
import { listProjects } from "@/services/projects";
import { listTags } from "@/services/tags";
import { listTasks } from "@/services/tasks";

export const metadata: Metadata = { title: "Tasks" };

type TasksPageProps = {
  searchParams: Promise<{ id?: string; tag?: string; project?: string; view?: string }>;
};

export default async function TasksPage({ searchParams }: TasksPageProps) {
  const params = await searchParams;
  const today = todayLocal();
  const tasks = listTasks();
  const projects = listProjects().map(({ id, title, color }) => ({ id, title, color }));
  const tags = listTags();

  return (
    <TasksWorkspace
      today={today}
      initialTasks={tasks}
      initialProjects={projects}
      initialTags={tags}
      initialEditId={params.id ?? null}
      initialTagFilter={params.tag ?? ""}
      initialProjectFilter={params.project ?? ""}
      initialView={params.view === "kanban" ? "kanban" : "list"}
    />
  );
}
