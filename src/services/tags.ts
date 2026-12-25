import { asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { pages, tags, tasks } from "@/db/schema";
import { found } from "./errors";
import { colorSchema, pageOf, patchOf, tagNameSchema, type Paging } from "./validation";

export const createTagSchema = z.strictObject({ name: tagNameSchema, color: colorSchema.optional() });
export const updateTagSchema = patchOf(createTagSchema);

const TAGGED_TABLES = [pages, tasks] as const;

export function listTags(paging: Paging = {}) {
  const { limit, offset } = pageOf(paging);
  return getDb().select().from(tags).orderBy(asc(tags.name)).limit(limit).offset(offset).all();
}

export function createTag(input: z.infer<typeof createTagSchema>) {
  return getDb().insert(tags).values(input).returning().get();
}

/** Updates a tag. A new name is also applied to every page and task that uses it. */
export function updateTag(id: string, patch: z.infer<typeof updateTagSchema>) {
  return getDb().transaction(
    (tx) => {
      const before = found(tx.select().from(tags).where(eq(tags.id, id)).get(), "Tag");
      const after = tx.update(tags).set(patch).where(eq(tags.id, id)).returning().get();
      if (after.name !== before.name) {
        for (const table of TAGGED_TABLES) {
          // DISTINCT: an item may already carry the new name as an unregistered tag.
          tx.run(sql`UPDATE ${table} SET tagsJson = (
              SELECT json_group_array(DISTINCT CASE WHEN value = ${before.name} THEN ${after.name} ELSE value END)
              FROM json_each(tagsJson))
            WHERE EXISTS (SELECT 1 FROM json_each(tagsJson) WHERE value = ${before.name})`);
        }
      }
      return after;
    },
    { behavior: "immediate" },
  );
}

/** Deletes a tag and removes it from every page and task. */
export function deleteTag(id: string) {
  getDb().transaction(
    (tx) => {
      const { name } = found(tx.delete(tags).where(eq(tags.id, id)).returning({ name: tags.name }).get(), "Tag");
      for (const table of TAGGED_TABLES) {
        tx.run(sql`UPDATE ${table} SET tagsJson = (
            SELECT json_group_array(value) FROM json_each(tagsJson) WHERE value <> ${name})
          WHERE EXISTS (SELECT 1 FROM json_each(tagsJson) WHERE value = ${name})`);
      }
    },
    { behavior: "immediate" },
  );
}
