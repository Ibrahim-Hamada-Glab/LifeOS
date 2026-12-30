import { isNotNull } from "drizzle-orm";
import { externalLinks, type LINK_PROVIDERS } from "@/db/schema";
import { getOwnerDb } from "@/services/scope";
import type { ExternalMetadata } from "@/services/validation";

export type TaskLink = {
  provider: (typeof LINK_PROVIDERS)[number];
  /** The work item number. Empty for captured emails and messages. */
  number: string;
  url: string | null;
  state: string;
  metadata?: ExternalMetadata;
};

export function toTaskLink(row: typeof externalLinks.$inferSelect): TaskLink {
  return {
    provider: row.provider,
    number: row.provider === "azure_devops" ? row.externalId.slice(row.externalId.lastIndexOf("/") + 1) : "",
    url: row.externalUrl,
    state: row.externalState,
    ...(row.externalMetadata ? { metadata: row.externalMetadata } : {}),
  };
}

/** What each synced or captured task came from, by task id. */
export async function listTaskLinks(): Promise<Record<string, TaskLink>> {
  const db = await getOwnerDb();
  const rows = await db.select().from(externalLinks).where(isNotNull(externalLinks.taskId)).all();
  return Object.fromEntries(rows.map((row) => [row.taskId, toTaskLink(row)]));
}
