import type { Metadata } from "next";
import { InsightsWorkspace } from "@/components/insights/insights-workspace";
import { getServerT } from "@/i18n/server";
import { withRequestTimeZone } from "@/lib/timezone";
import { getWorkInsights } from "@/services/insights";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT("shell");
  return { title: t("nav.insights") };
}

export default async function InsightsPage() {
  return withRequestTimeZone(async () => <InsightsWorkspace insights={await getWorkInsights()} />);
}
