import type { Metadata } from "next";
import { TaskLinksProvider } from "@/components/tasks/task-badges";
import { TasksWorkspace } from "@/components/tasks/tasks-workspace";
import { getServerT } from "@/i18n/server";
import { todayLocal } from "@/lib/date";
import { isGuest } from "@/lib/tenant";
import { withRequestTimeZone } from "@/lib/timezone";
import { listTaskLinks } from "@/services/integrations/source-links";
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
    const [tasks, allProjects, tags, links] = await Promise.all([
      listTasks(),
      listProjects(),
      listTags(),
      isGuest().then((guest) => (guest ? null : listTaskLinks())),
    ]);
    const projects = allProjects.map(({ id, title, color }) => ({ id, title, color }));

    return (
      <TaskLinksProvider links={links}>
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
      </TaskLinksProvider>
    );
  });
}
