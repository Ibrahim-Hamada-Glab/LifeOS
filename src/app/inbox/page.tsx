import type { Metadata } from "next";
import { InboxWorkspace } from "@/components/inbox/inbox-workspace";
import { getServerT } from "@/i18n/server";
import { listInboxItems } from "@/services/inbox";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT("shell");
  return { title: t("nav.inbox") };
}

export default async function InboxPage() {
  const items = await listInboxItems();
  const initialItems = items.map(({ id, content, source, processed, createdAt }) => ({
    id,
    content,
    source,
    processed,
    createdAt,
  }));

  return <InboxWorkspace initialItems={initialItems} />;
}
