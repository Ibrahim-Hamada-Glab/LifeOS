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
export async function listPages(filter: Partial<z.infer<typeof pageFilterSchema>> = {}) {
  const { limit, offset } = pageOf(filter);
  const db = await getDb();
  return db
    .select(summaryColumns)
    .from(pages)
    .where(filter.isFavorite === undefined ? undefined : eq(pages.isFavorite, filter.isFavorite))
    .orderBy(desc(pages.isFavorite), desc(pages.updatedAt), desc(pages.id))
    .limit(limit)
    .offset(offset)
    .all();
}

export async function getPage(id: string) {
  const db = await getDb();
  return found(await db.select().from(pages).where(eq(pages.id, id)).get(), "Page");
}

/** Full page Notes opens by default: the first page with the active tag, or the first page. */
export async function getDefaultPage(activeTag: string | null) {
  const db = await getDb();
  const row = await db
    .select()
    .from(pages)
    .where(
      activeTag ? sql`EXISTS (SELECT 1 FROM json_each(tagsJson) WHERE value = ${activeTag})` : undefined,
    )
    .orderBy(desc(pages.isFavorite), desc(pages.updatedAt), desc(pages.id))
    .limit(1)
    .get();
  return row ?? null;
}

export async function createPage(input: z.infer<typeof createPageSchema>) {
  const db = await getDb();
  return db.insert(pages).values(input).returning().get();
}

/** True when candidateId is pageId itself or sits anywhere below it. */
async function isInSubtree(pageId: string, candidateId: string): Promise<boolean> {
  const db = await getDb();
  const rows = await db.all(sql`
    WITH RECURSIVE subtree(id) AS (
      SELECT ${pageId}
      UNION
      SELECT p.id FROM pages p JOIN subtree s ON p.parentId = s.id
    )
    SELECT id FROM subtree WHERE id = ${candidateId}`);
  return rows.length > 0;
}

export async function updatePage(id: string, patch: z.infer<typeof updatePageSchema>) {
  if (patch.parentId && (await isInSubtree(id, patch.parentId))) {
    throw new InvalidInputError("A page cannot be moved inside itself or one of its subpages");
  }
  const db = await getDb();
  const row = await db
    .update(pages)
    .set({ ...patch, updatedAt: new Date().toISOString() })
    .where(eq(pages.id, id))
    .returning()
    .get();
  return found(row, "Page");
}

/** Deletes one page. Its subpages move up to the deleted page's parent. */
export async function deletePage(id: string) {
  const db = await getDb();
  const [, deleted] = await db.batch([
    db
      .update(pages)
      .set({ parentId: sql`(SELECT parentId FROM pages WHERE id = ${id})` })
      .where(eq(pages.parentId, id)),
    db.delete(pages).where(eq(pages.id, id)).returning({ id: pages.id }),
  ]);
  found(deleted.at(0), "Page");
}
