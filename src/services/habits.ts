import { and, asc, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import { habitLogs, habits } from "@/db/schema";
import { MAX_GUEST_HABIT_LOGS } from "@/lib/limits";
import { found } from "./errors";
import { assertLinked, getScope, insertOwn } from "./scope";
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
  const { db, own } = await getScope();
  return db
    .select()
    .from(habits)
    .where(own(habits))
    .orderBy(asc(habits.createdAt), asc(habits.id))
    .limit(limit)
    .offset(offset)
    .all();
}

export async function getHabit(id: string) {
  const { db, own } = await getScope();
  return found(await db.select().from(habits).where(and(own(habits), eq(habits.id, id))).get(), "Habit");
}

export async function createHabit(input: z.infer<typeof createHabitSchema>) {
  const scope = await getScope();
  return insertOwn(scope, habits, (tenantId) => scope.db.insert(habits).values({ ...input, tenantId }).returning().get());
}

export async function updateHabit(id: string, patch: z.infer<typeof updateHabitSchema>) {
  const { db, own } = await getScope();
  return found(await db.update(habits).set(patch).where(and(own(habits), eq(habits.id, id))).returning().get(), "Habit");
}

/** Deletes a habit together with its logs. */
export async function deleteHabit(id: string) {
  const { db, own } = await getScope();
  found(await db.delete(habits).where(and(own(habits), eq(habits.id, id))).returning({ id: habits.id }).get(), "Habit");
}

/** API requests must give a range. Calls from inside the app may leave it out, because best streaks need every log. */
export async function listHabitLogs({ from, to }: Partial<z.infer<typeof habitLogRangeSchema>> = {}) {
  const { db, own } = await getScope();
  return db
    .select()
    .from(habitLogs)
    .where(and(own(habitLogs), from ? gte(habitLogs.date, from) : undefined, to ? lte(habitLogs.date, to) : undefined))
    .orderBy(asc(habitLogs.date))
    .all();
}

/** Sets whether a habit was completed on a date, replacing any earlier log. */
export async function setHabitLog(input: z.infer<typeof habitLogSchema>) {
  const scope = await getScope();
  await assertLinked(scope, habits, input.habitId);
  return insertOwn(
    scope,
    habitLogs,
    (tenantId) =>
      scope.db
        .insert(habitLogs)
        .values({ ...input, tenantId })
        .onConflictDoUpdate({ target: [habitLogs.habitId, habitLogs.date], set: { completed: input.completed } })
        .returning()
        .get(),
    {
      max: MAX_GUEST_HABIT_LOGS,
      existing: and(eq(habitLogs.habitId, input.habitId), eq(habitLogs.date, input.date)),
    },
  );
}
