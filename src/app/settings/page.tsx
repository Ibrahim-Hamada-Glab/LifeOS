import type { Metadata } from "next";
import { headers } from "next/headers";
import { GuestPlaceholder } from "@/components/guest-placeholder";
import { Card, PageHeader } from "@/components/section";
import { SettingsForm } from "@/components/settings-form";
import { BackupTab } from "@/components/settings/BackupTab";
import { IntegrationsTab } from "@/components/settings/IntegrationsTab";
import { McpSetupTab } from "@/components/settings/McpSetupTab";
import { getServerT } from "@/i18n/server";
import { isLocalHost } from "@/lib/host";
import { isGuest } from "@/lib/tenant";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT("shell");
  return { title: t("nav.settings") };
}

export default async function SettingsPage() {
  const [guest, t] = await Promise.all([isGuest(), getServerT("settings")]);
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title={t("title")} description={t("description")} />
      <Card>
        <SettingsForm />
      </Card>
      <Card title={t("integrations.cardTitle")}>
        {guest ? <GuestPlaceholder feature={t("integrations.cardTitle")} /> : <IntegrationsTab />}
      </Card>
      <Card title={t("backup.cardTitle")}>
        {guest ? <GuestPlaceholder feature={t("backup.cardTitle")} /> : <BackupTab />}
      </Card>
      <Card title={t("mcp.cardTitle")}>
        {guest ? (
          <GuestPlaceholder feature={t("mcp.guestFeature")} />
        ) : (
          <McpSetupTab isLocal={isLocalHost((await headers()).get("host"))} />
        )}
      </Card>
    </div>
  );
}
