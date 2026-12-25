import type { Metadata } from "next";
import { InboxWorkspace } from "@/components/inbox/inbox-workspace";
import { getServerT } from "@/i18n/server";
import { DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT } from "@/lib/limits";
import { listInboxItems } from "@/services/inbox";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT("shell");
  return { title: t("nav.inbox") };
}

const PROCESSED_PAGE_SIZE = DEFAULT_LIST_LIMIT;

export default async function InboxPage() {
  const [unprocessed, processedPage] = await Promise.all([
    listInboxItems({ processed: false, limit: MAX_LIST_LIMIT }),
    listInboxItems({ processed: true, limit: PROCESSED_PAGE_SIZE + 1 }),
  ]);

  const hasMoreProcessed = processedPage.length > PROCESSED_PAGE_SIZE;
  const processed = hasMoreProcessed ? processedPage.slice(0, PROCESSED_PAGE_SIZE) : processedPage;

  const toView = ({ id, content, source, processed: isProcessed, createdAt }: (typeof unprocessed)[number]) => ({
    id,
    content,
    source,
    processed: isProcessed,
    createdAt,
  });

  const initialItems = [...unprocessed, ...processed]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    .map(toView);

  return (
    <InboxWorkspace
      initialItems={initialItems}
      initialHasMoreProcessed={hasMoreProcessed}
      processedPageSize={PROCESSED_PAGE_SIZE}
    />
  );
}
