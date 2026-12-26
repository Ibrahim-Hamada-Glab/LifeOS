import { and, count, desc, eq, lt, or } from "drizzle-orm";
import { z } from "zod";
import { INBOX_SOURCES, TASK_PRIORITIES, TASK_RECURRENCE_RULES, inboxItems } from "@/db/schema";
import { MAX_INBOX_CONTENT, MAX_RECURRENCE_INTERVAL, MAX_TITLE } from "@/lib/limits";
import { found, InvalidInputError } from "./errors";
import { createPage } from "./pages";
import { getScope, insertOwn } from "./scope";
import { createTask } from "./tasks";
import { dateSchema, idSchema, pageOf, pagingSchema, patchOf, tagsSchema, titleSchema } from "./validation";

export const inboxContentSchema = z.string().trim().min(1).max(MAX_INBOX_CONTENT);

export const createInboxItemSchema = z.strictObject({
  content: inboxContentSchema,
  source: z.enum(INBOX_SOURCES).default("text"),
});

export const updateInboxItemSchema = patchOf(
  z.strictObject({
    content: inboxContentSchema,
    processed: z.boolean(),
  }),
);

export const inboxFilterSchema = pagingSchema
  .extend({
    processed: z.stringbool().optional(),
    source: z.enum(INBOX_SOURCES).optional(),
    beforeCreatedAt: z.iso.datetime().optional(),
    beforeId: idSchema.optional(),
  })
  .refine(
    (filter) => (filter.beforeCreatedAt === undefined) === (filter.beforeId === undefined),
    "Send both beforeCreatedAt and beforeId together",
  );

export const convertToTaskSchema = z.strictObject({
  title: titleSchema.optional(),
  description: z.string().optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  dueDate: dateSchema.nullable().optional(),
  projectId: idSchema.nullable().optional(),
  tags: tagsSchema.optional(),
  recurrenceRule: z.enum(TASK_RECURRENCE_RULES).optional(),
  recurrenceInterval: z.number().int().min(1).max(MAX_RECURRENCE_INTERVAL).optional(),
});

export const convertToNoteSchema = z.strictObject({
  title: titleSchema.optional(),
  parentId: idSchema.nullable().optional(),
  projectId: idSchema.nullable().optional(),
  tags: tagsSchema.optional(),
});

export type InboxItemRow = typeof inboxItems.$inferSelect;
export type ConvertToTaskOptions = z.infer<typeof convertToTaskSchema>;
export type ConvertToNoteOptions = z.infer<typeof convertToNoteSchema>;

/** Picks the first non-empty line trimmed to MAX_TITLE so long captures convert cleanly. */
export function deriveInboxTitle(content: string): string {
  const firstLine =
    content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? content.trim();
  return firstLine.slice(0, MAX_TITLE).trim() || "Untitled";
}

export async function listInboxItems(filter: Partial<z.infer<typeof inboxFilterSchema>> = {}) {
  const { limit, offset } = pageOf(filter);
  const { db, own } = await getScope();
  const beforeCreatedAt = filter.beforeCreatedAt ? new Date(filter.beforeCreatedAt).toISOString() : undefined;
  const cursor =
    beforeCreatedAt && filter.beforeId
      ? or(
          lt(inboxItems.createdAt, beforeCreatedAt),
          and(eq(inboxItems.createdAt, beforeCreatedAt), lt(inboxItems.id, filter.beforeId)),
        )
      : undefined;
  return db
    .select()
    .from(inboxItems)
    .where(
      and(
        own(inboxItems),
        filter.processed === undefined ? undefined : eq(inboxItems.processed, filter.processed),
        filter.source ? eq(inboxItems.source, filter.source) : undefined,
        cursor,
      ),
    )
    .orderBy(desc(inboxItems.createdAt), desc(inboxItems.id))
    .limit(limit)
    .offset(offset)
    .all();
}

export async function countInboxByStatus(): Promise<{ unprocessed: number; processed: number }> {
  const { db, own } = await getScope();
  const rows = await db
    .select({ processed: inboxItems.processed, total: count() })
    .from(inboxItems)
    .where(own(inboxItems))
    .groupBy(inboxItems.processed)
    .all();
  let unprocessed = 0;
  let processed = 0;
  for (const row of rows) {
    if (row.processed) processed = Number(row.total ?? 0);
    else unprocessed = Number(row.total ?? 0);
  }
  return { unprocessed, processed };
}

export async function countUnprocessedInbox(): Promise<number> {
  const { db, own } = await getScope();
  const row = await db
    .select({ total: count() })
    .from(inboxItems)
    .where(and(own(inboxItems), eq(inboxItems.processed, false)))
    .get();
  return Number(row?.total ?? 0);
}

export async function getInboxItem(id: string) {
  const { db, own } = await getScope();
  return found(await db.select().from(inboxItems).where(and(own(inboxItems), eq(inboxItems.id, id))).get(), "Inbox item");
}

export async function createInboxItem(input: z.infer<typeof createInboxItemSchema>) {
  const scope = await getScope();
  return insertOwn(scope, inboxItems, (tenantId) =>
    scope.db
      .insert(inboxItems)
      .values({ ...input, tenantId })
      .returning()
      .get(),
  );
}

export async function updateInboxItem(id: string, patch: z.infer<typeof updateInboxItemSchema>) {
  const { db, own } = await getScope();
  const row = await db
    .update(inboxItems)
    .set(patch)
    .where(and(own(inboxItems), eq(inboxItems.id, id)))
    .returning()
    .get();
  return found(row, "Inbox item");
}

export async function deleteInboxItem(id: string) {
  const { db, own } = await getScope();
  found(
    await db.delete(inboxItems).where(and(own(inboxItems), eq(inboxItems.id, id))).returning({ id: inboxItems.id }).get(),
    "Inbox item",
  );
}

async function claimForConversion(inboxId: string): Promise<InboxItemRow> {
  const { db, own } = await getScope();
  const claimed = await db
    .update(inboxItems)
    .set({ processed: true })
    .where(and(own(inboxItems), eq(inboxItems.id, inboxId), eq(inboxItems.processed, false)))
    .returning()
    .get();
  if (claimed) return claimed;
  // Distinguish missing item (404) from already-processed item (400).
  await getInboxItem(inboxId);
  throw new InvalidInputError("This inbox item has already been processed", "inboxAlreadyProcessed");
}

async function releaseClaim(inboxId: string): Promise<void> {
  const { db, own } = await getScope();
  await db
    .update(inboxItems)
    .set({ processed: false })
    .where(and(own(inboxItems), eq(inboxItems.id, inboxId)))
    .run();
}

export async function convertToTask(inboxId: string, options: ConvertToTaskOptions = {}) {
  const claimed = await claimForConversion(inboxId);
  const title = options.title ?? deriveInboxTitle(claimed.content);
  const description = options.description ?? (claimed.content !== title ? claimed.content : "");
  try {
    const task = await createTask({
      ...options,
      title,
      description,
    });
    return { inboxItem: claimed, task };
  } catch (error) {
    await releaseClaim(inboxId);
    throw error;
  }
}

export async function convertToNote(inboxId: string, parentIdOrOptions?: string | null | ConvertToNoteOptions) {
  const options: ConvertToNoteOptions =
    typeof parentIdOrOptions === "string" || parentIdOrOptions === null
      ? { parentId: parentIdOrOptions }
      : (parentIdOrOptions ?? {});
  const claimed = await claimForConversion(inboxId);
  const title = options.title ?? deriveInboxTitle(claimed.content);
  try {
    const note = await createPage({
      title,
      content: claimed.content,
      parentId: options.parentId ?? null,
      projectId: options.projectId ?? null,
      tags: options.tags,
    });
    return { inboxItem: claimed, note };
  } catch (error) {
    await releaseClaim(inboxId);
    throw error;
  }
}
