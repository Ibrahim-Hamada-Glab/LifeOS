import { desc, eq, getTableColumns, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { pages } from "@/db/schema";
import { found, InvalidInputError } from "./errors";
import { iconSchema, idSchema, pageOf, pagingSchema, patchOf, tagsSchema, titleSchema } from "./validation";

export const createPageSchema = z.strictObject({
  title: titleSchema,
  parentId: idSchema.nullable().optional(),
  icon: iconSchema.optional(),
  content: z.string().optional(),
  tags: tagsSchema.optional(),
  projectId: idSchema.nullable().optional(),
  isFavorite: z.boolean().optional(),
});
export const updatePageSchema = patchOf(createPageSchema);

export const pageFilterSchema = pagingSchema.extend({ isFavorite: z.stringbool().optional() });

const { content: _content, ...summaryColumns } = getTableColumns(pages);

/** Lists pages without their content, favorites first. */
export function listPages(filter: Partial<z.infer<typeof pageFilterSchema>> = {}) {
  const { limit, offset } = pageOf(filter);
  return getDb()
    .select(summaryColumns)
    .from(pages)
    .where(filter.isFavorite === undefined ? undefined : eq(pages.isFavorite, filter.isFavorite))
    .orderBy(desc(pages.isFavorite), desc(pages.updatedAt), desc(pages.id))
    .limit(limit)
    .offset(offset)
    .all();
}

export function getPage(id: string) {
  return found(getDb().select().from(pages).where(eq(pages.id, id)).get(), "Page");
}

export function createPage(input: z.infer<typeof createPageSchema>) {
  return getDb().insert(pages).values(input).returning().get();
}

/** True when candidateId is pageId itself or sits anywhere below it. */
function isInSubtree(pageId: string, candidateId: string): boolean {
  const rows = getDb().all(sql`
    WITH RECURSIVE subtree(id) AS (
      SELECT ${pageId}
      UNION
      SELECT p.id FROM pages p JOIN subtree s ON p.parentId = s.id
    )
    SELECT id FROM subtree WHERE id = ${candidateId}`);
  return rows.length > 0;
}

export function updatePage(id: string, patch: z.infer<typeof updatePageSchema>) {
  if (patch.parentId && isInSubtree(id, patch.parentId)) {
    throw new InvalidInputError("A page cannot be moved inside itself or one of its subpages");
  }
  const row = getDb()
    .update(pages)
    .set({ ...patch, updatedAt: new Date().toISOString() })
    .where(eq(pages.id, id))
    .returning()
    .get();
  return found(row, "Page");
}

/** Deletes one page. Its subpages move up to the deleted page's parent. */
export function deletePage(id: string) {
  getDb().transaction(
    (tx) => {
      const page = found(tx.select({ parentId: pages.parentId }).from(pages).where(eq(pages.id, id)).get(), "Page");
      tx.update(pages).set({ parentId: page.parentId }).where(eq(pages.parentId, id)).run();
      tx.delete(pages).where(eq(pages.id, id)).run();
    },
    { behavior: "immediate" },
  );
}
