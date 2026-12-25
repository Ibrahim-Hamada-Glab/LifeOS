import { asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { pages, tags, tasks } from "@/db/schema";
import { found } from "./errors";
import { colorSchema, pageOf, patchOf, tagNameSchema, type Paging } from "./validation";

export const createTagSchema = z.strictObject({ name: tagNameSchema, color: colorSchema.optional() });
export const updateTagSchema = patchOf(createTagSchema);

type TaggedTable = typeof pages | typeof tasks;

export async function listTags(paging: Paging = {}) {
  const { limit, offset } = pageOf(paging);
  const db = await getDb();
  return db.select().from(tags).orderBy(asc(tags.name)).limit(limit).offset(offset).all();
}

export async function createTag(input: z.infer<typeof createTagSchema>) {
  const db = await getDb();
  return db.insert(tags).values(input).returning().get();
}

/** The tag's name as stored when the statement runs, so it must run before the tag itself changes. */
const storedName = (id: string) => sql`(SELECT name FROM tags WHERE id = ${id})`;

/** Updates a tag. A new name is also applied to every page and task that uses it. */
export async function updateTag(id: string, patch: z.infer<typeof updateTagSchema>) {
  const db = await getDb();
  const update = db.update(tags).set(patch).where(eq(tags.id, id)).returning();
  const { name } = patch;
  if (name === undefined) return found(await update.get(), "Tag");

  // DISTINCT: an item may already carry the new name as an unregistered tag.
  const rename = (table: TaggedTable) =>
    db.run(sql`UPDATE ${table} SET tagsJson = (
        SELECT json_group_array(DISTINCT CASE WHEN value = ${storedName(id)} THEN ${name} ELSE value END)
        FROM json_each(tagsJson))
      WHERE ${storedName(id)} <> ${name}
        AND EXISTS (SELECT 1 FROM json_each(tagsJson) WHERE value = ${storedName(id)})`);
  const [, , updated] = await db.batch([rename(pages), rename(tasks), update]);
  return found(updated.at(0), "Tag");
}

/** Deletes a tag and removes it from every page and task. */
export async function deleteTag(id: string) {
  const db = await getDb();
  const remove = (table: TaggedTable) =>
    db.run(sql`UPDATE ${table} SET tagsJson = (
        SELECT json_group_array(value) FROM json_each(tagsJson) WHERE value <> ${storedName(id)})
      WHERE EXISTS (SELECT 1 FROM json_each(tagsJson) WHERE value = ${storedName(id)})`);
  const [, , deleted] = await db.batch([
    remove(pages),
    remove(tasks),
    db.delete(tags).where(eq(tags.id, id)).returning({ id: tags.id }),
  ]);
  found(deleted.at(0), "Tag");
}
