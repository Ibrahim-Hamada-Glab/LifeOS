import type { Metadata } from "next";
import { ProjectsWorkspace } from "@/components/projects/projects-workspace";
import { getServerT } from "@/i18n/server";
import { todayLocal } from "@/lib/date";
import { withRequestTimeZone } from "@/lib/timezone";
import { listPages } from "@/services/pages";
import { listProjects } from "@/services/projects";
import { listTasks } from "@/services/tasks";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT("shell");
  return { title: t("nav.projects") };
}

type ProjectsPageProps = {
  searchParams: Promise<{ id?: string }>;
};

export default async function ProjectsPage({ searchParams }: ProjectsPageProps) {
  return withRequestTimeZone(async () => {
    const params = await searchParams;
    const today = todayLocal();
    const [projects, allTasks, allPages] = await Promise.all([listProjects(), listTasks(), listPages()]);
    const tasks = allTasks.map(({ id, title, status, priority, dueDate, projectId }) => ({
      id,
      title,
      status,
      priority,
      dueDate,
      projectId,
    }));
    const notes = allPages.map(({ id, title, icon, tags, projectId, updatedAt }) => ({
      id,
      title,
      icon,
      tags,
      projectId,
      updatedAt,
    }));

    return (
      <ProjectsWorkspace
        today={today}
        initialProjects={projects}
        initialTasks={tasks}
        initialNotes={notes}
        initialSelectedId={params.id ?? null}
      />
    );
  });
}
