import type { Metadata } from "next";
import { TasksWorkspace } from "@/components/tasks/tasks-workspace";
import { getServerT } from "@/i18n/server";
import { todayLocal } from "@/lib/date";
import { withRequestTimeZone } from "@/lib/timezone";
import { listProjects } from "@/services/projects";
import { listTags } from "@/services/tags";
import { listTasks } from "@/services/tasks";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT("shell");
  return { title: t("nav.tasks") };
}

type TasksPageProps = {
  searchParams: Promise<{ id?: string; tag?: string; project?: string; view?: string }>;
};

export default async function TasksPage({ searchParams }: TasksPageProps) {
  return withRequestTimeZone(async () => {
    const params = await searchParams;
    const today = todayLocal();
    const [tasks, allProjects, tags] = await Promise.all([listTasks(), listProjects(), listTags()]);
    const projects = allProjects.map(({ id, title, color }) => ({ id, title, color }));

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
  });
}
