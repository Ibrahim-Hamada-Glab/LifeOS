import { and, desc, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { journalEntries } from "@/db/schema";
import { MAX_MOOD } from "@/lib/limits";
import { found } from "./errors";
import { getScope, insertOwn } from "./scope";
import { dateSchema, pageOf, pagingSchema, patchOf } from "./validation";

export const saveJournalSchema = patchOf(
  z.strictObject({ content: z.string(), mood: z.string().trim().min(1).max(MAX_MOOD).nullable() }),
);

export const journalFilterSchema = pagingSchema.extend({
  from: dateSchema.optional(),
  to: dateSchema.optional(),
});

export async function listJournalEntries({ from, to, ...paging }: Partial<z.infer<typeof journalFilterSchema>> = {}) {
  const { limit, offset } = pageOf(paging);
  const { db, own } = await getScope();
  return db
    .select()
    .from(journalEntries)
    .where(and(own(journalEntries), from ? gte(journalEntries.date, from) : undefined, to ? lte(journalEntries.date, to) : undefined))
    .orderBy(desc(journalEntries.date))
    .limit(limit)
    .offset(offset)
    .all();
}

export async function getJournalEntry(date: string) {
  const { db, own } = await getScope();
  return found(await db.select().from(journalEntries).where(and(own(journalEntries), eq(journalEntries.date, date))).get(), "Journal entry");
}

/** Creates or updates the single entry for a date. Omitted fields keep their value. */
export async function saveJournalEntry(date: string, input: z.infer<typeof saveJournalSchema>) {
  const updatedAt = new Date().toISOString();
  const scope = await getScope();
  return insertOwn(
    scope,
    journalEntries,
    (tenantId) =>
      scope.db
        .insert(journalEntries)
        .values({ ...input, tenantId, date, updatedAt })
        .onConflictDoUpdate({ target: [journalEntries.tenantId, journalEntries.date], set: { ...input, updatedAt } })
        .returning()
        .get(),
    { existing: eq(journalEntries.date, date) },
  );
}

export async function deleteJournalEntry(date: string) {
  const { db, own } = await getScope();
  const row = await db
    .delete(journalEntries)
    .where(and(own(journalEntries), eq(journalEntries.date, date)))
    .returning({ id: journalEntries.id })
    .get();
  found(row, "Journal entry");
}
