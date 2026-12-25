import { and, desc, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { journalEntries } from "@/db/schema";
import { found } from "./errors";
import { patchOf, type DateRange } from "./validation";

const MAX_MOOD = 32;

export const saveJournalSchema = patchOf(
  z.strictObject({ content: z.string(), mood: z.string().trim().min(1).max(MAX_MOOD).nullable() }),
);

export function listJournalEntries({ from, to }: DateRange = {}) {
  return getDb()
    .select()
    .from(journalEntries)
    .where(and(from ? gte(journalEntries.date, from) : undefined, to ? lte(journalEntries.date, to) : undefined))
    .orderBy(desc(journalEntries.date))
    .all();
}

export function getJournalEntry(date: string) {
  return found(getDb().select().from(journalEntries).where(eq(journalEntries.date, date)).get(), "Journal entry");
}

/** Creates or updates the single entry for a date. Omitted fields keep their value. */
export function saveJournalEntry(date: string, input: z.infer<typeof saveJournalSchema>) {
  const updatedAt = new Date().toISOString();
  return getDb()
    .insert(journalEntries)
    .values({ ...input, date, updatedAt })
    .onConflictDoUpdate({ target: journalEntries.date, set: { ...input, updatedAt } })
    .returning()
    .get();
}

export function deleteJournalEntry(date: string) {
  const row = getDb()
    .delete(journalEntries)
    .where(eq(journalEntries.date, date))
    .returning({ id: journalEntries.id })
    .get();
  found(row, "Journal entry");
}
