import { and, asc, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { habitLogs, habits } from "@/db/schema";
import { found } from "./errors";
import { colorSchema, dateSchema, iconSchema, idSchema, pageOf, patchOf, titleSchema, type Paging } from "./validation";

export const createHabitSchema = z.strictObject({
  title: titleSchema,
  icon: iconSchema.optional(),
  color: colorSchema.optional(),
});
export const updateHabitSchema = patchOf(createHabitSchema);

export const habitLogSchema = z.strictObject({
  habitId: idSchema,
  date: dateSchema,
  completed: z.boolean(),
});

/** Logs are small and shown by period, so a full date range bounds them instead of a limit. */
export const habitLogRangeSchema = z.object({ from: dateSchema, to: dateSchema });

export async function listHabits(paging: Paging = {}) {
  const { limit, offset } = pageOf(paging);
  const db = await getDb();
  return db
    .select()
    .from(habits)
    .orderBy(asc(habits.createdAt), asc(habits.id))
    .limit(limit)
    .offset(offset)
    .all();
}

export async function getHabit(id: string) {
  const db = await getDb();
  return found(await db.select().from(habits).where(eq(habits.id, id)).get(), "Habit");
}

export async function createHabit(input: z.infer<typeof createHabitSchema>) {
  const db = await getDb();
  return db.insert(habits).values(input).returning().get();
}

export async function updateHabit(id: string, patch: z.infer<typeof updateHabitSchema>) {
  const db = await getDb();
  return found(await db.update(habits).set(patch).where(eq(habits.id, id)).returning().get(), "Habit");
}

/** Deletes a habit together with its logs. */
export async function deleteHabit(id: string) {
  const db = await getDb();
  found(await db.delete(habits).where(eq(habits.id, id)).returning({ id: habits.id }).get(), "Habit");
}

/** API requests must give a range. Calls from inside the app may leave it out, because best streaks need every log. */
export async function listHabitLogs({ from, to }: Partial<z.infer<typeof habitLogRangeSchema>> = {}) {
  const db = await getDb();
  return db
    .select()
    .from(habitLogs)
    .where(and(from ? gte(habitLogs.date, from) : undefined, to ? lte(habitLogs.date, to) : undefined))
    .orderBy(asc(habitLogs.date))
    .all();
}

/** Sets whether a habit was completed on a date, replacing any earlier log. */
export async function setHabitLog(input: z.infer<typeof habitLogSchema>) {
  const db = await getDb();
  return db
    .insert(habitLogs)
    .values(input)
    .onConflictDoUpdate({ target: [habitLogs.habitId, habitLogs.date], set: { completed: input.completed } })
    .returning()
    .get();
}
