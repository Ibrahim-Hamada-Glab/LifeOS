import type { Metadata } from "next";
import { TaskLinksProvider } from "@/components/tasks/task-badges";
import { TasksWorkspace } from "@/components/tasks/tasks-workspace";
import { getServerT } from "@/i18n/server";
import { todayLocal } from "@/lib/date";
import { isGuest } from "@/lib/tenant";
import { withRequestTimeZone } from "@/lib/timezone";
import { isAzureDevOpsWriteBackEnabled } from "@/services/integrations/config";
import { getAdoSyncStatus, listConnectedPullRequests } from "@/services/integrations/pull-requests";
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
    const now = new Date();
    const today = todayLocal();
    const guest = await isGuest();
    const [tasks, allProjects, tags, links, pullRequests, adoSync, adoWriteBackEnabled] = await Promise.all([
      listTasks(),
      listProjects(),
      listTags(),
      guest ? null : listTaskLinks(),
      guest ? null : listConnectedPullRequests(),
      guest ? null : getAdoSyncStatus(),
      guest ? null : isAzureDevOpsWriteBackEnabled(),
    ]);
    const projects = allProjects.map(({ id, title, color }) => ({ id, title, color }));

    return (
      <TaskLinksProvider links={links}>
        <TasksWorkspace
          today={today}
          initialNowMs={now.getTime()}
          initialTasks={tasks}
          initialProjects={projects}
          initialTags={tags}
          initialEditId={params.id ?? null}
          initialTagFilter={params.tag ?? ""}
          initialProjectFilter={params.project ?? ""}
          initialView={params.view === "kanban" ? "kanban" : "list"}
          pullRequests={pullRequests}
          adoSync={adoSync}
          adoWriteBackEnabled={adoWriteBackEnabled}
        />
      </TaskLinksProvider>
    );
  });
}
