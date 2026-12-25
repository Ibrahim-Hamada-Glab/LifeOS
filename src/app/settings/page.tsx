import type { Metadata } from "next";
import { Card, PageHeader } from "@/components/section";
import { SettingsForm } from "@/components/settings-form";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Settings" description="Changes are saved as you make them." />
      <Card>
        <SettingsForm />
      </Card>
    </div>
  );
}
