import type { Metadata } from "next";
import { InsightsWorkspace } from "@/components/insights/insights-workspace";
import { getServerT } from "@/i18n/server";
import { withRequestTimeZone } from "@/lib/timezone";
import { getWorkInsights } from "@/services/insights";
import { listTasks } from "@/services/tasks";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT("shell");
  return { title: t("nav.insights") };
}

export default async function InsightsPage() {
  return withRequestTimeZone(async () => {
    const [insights, openTasks] = await Promise.all([getWorkInsights(), listTasks({ open: true })]);
    // Time is often logged after the task is done, so recently completed tasks can be picked too.
    const tasks = [...openTasks, ...insights.completedTasks].map(({ id, title }) => ({ id, title }));
    return <InsightsWorkspace insights={insights} tasks={tasks} />;
  });
}
