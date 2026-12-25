import type { Metadata } from "next";
import { headers } from "next/headers";
import { Card, PageHeader } from "@/components/section";
import { SettingsForm } from "@/components/settings-form";
import { BackupTab } from "@/components/settings/BackupTab";
import { McpSetupTab } from "@/components/settings/McpSetupTab";
import { isLocalHost } from "@/lib/host";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title="Settings" description="Changes are saved as you make them." />
      <Card>
        <SettingsForm />
      </Card>
      <Card title="Backup">
        <BackupTab />
      </Card>
      <Card title="AI agents (MCP)">
        <McpSetupTab isLocal={isLocalHost((await headers()).get("host"))} />
      </Card>
    </div>
  );
}
