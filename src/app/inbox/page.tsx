import type { Metadata } from "next";
import { InboxWorkspace, type InboxCursor } from "@/components/inbox/inbox-workspace";
import { getServerT } from "@/i18n/server";
import { DEFAULT_LIST_LIMIT } from "@/lib/limits";
import { countProcessedInbox, countUnprocessedInbox, listInboxItems } from "@/services/inbox";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT("shell");
  return { title: t("nav.inbox") };
}

const INBOX_PAGE_SIZE = DEFAULT_LIST_LIMIT;

function tailCursor(rows: ReadonlyArray<{ createdAt: string; id: string }>): InboxCursor | null {
  const last = rows.at(-1);
  return last ? { createdAt: last.createdAt, id: last.id } : null;
}

export default async function InboxPage() {
  const [unprocessedPage, processedPage, totalUnprocessed, totalProcessed] = await Promise.all([
    listInboxItems({ processed: false, limit: INBOX_PAGE_SIZE + 1 }),
    listInboxItems({ processed: true, limit: INBOX_PAGE_SIZE + 1 }),
    countUnprocessedInbox(),
    countProcessedInbox(),
  ]);

  const hasMoreUnprocessed = unprocessedPage.length > INBOX_PAGE_SIZE;
  const unprocessed = hasMoreUnprocessed ? unprocessedPage.slice(0, INBOX_PAGE_SIZE) : unprocessedPage;
  const hasMoreProcessed = processedPage.length > INBOX_PAGE_SIZE;
  const processed = hasMoreProcessed ? processedPage.slice(0, INBOX_PAGE_SIZE) : processedPage;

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
      initialUnprocessedTotal={totalUnprocessed}
      initialProcessedTotal={totalProcessed}
      initialHasMoreUnprocessed={hasMoreUnprocessed}
      initialHasMoreProcessed={hasMoreProcessed}
      initialUnprocessedCursor={tailCursor(unprocessed)}
      initialProcessedCursor={tailCursor(processed)}
      pageSize={INBOX_PAGE_SIZE}
    />
  );
}
