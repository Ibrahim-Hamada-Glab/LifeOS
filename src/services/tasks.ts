import { and, asc, eq, gte, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { TASK_PRIORITIES, TASK_RECURRENCE_RULES, TASK_STATUSES, projects, tasks } from "@/db/schema";
import { nextRecurrenceDate } from "@/lib/date";
import { MAX_RECURRENCE_INTERVAL } from "@/lib/limits";
import { found } from "./errors";
import { assertLinked, getScope, insertOwn } from "./scope";
import { dateSchema, idSchema, pageOf, pagingSchema, patchOf, tagsSchema, titleSchema } from "./validation";

export const createTaskSchema = z.strictObject({
  title: titleSchema,
  description: z.string().optional(),
  status: z.enum(TASK_STATUSES).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  dueDate: dateSchema.nullable().optional(),
  tags: tagsSchema.optional(),
  projectId: idSchema.nullable().optional(),
  order: z.number().int().optional(),
  recurrenceRule: z.enum(TASK_RECURRENCE_RULES).optional(),
  recurrenceInterval: z.number().int().min(1).max(MAX_RECURRENCE_INTERVAL).optional(),
});
export const updateTaskSchema = patchOf(createTaskSchema);

export type TaskRow = typeof tasks.$inferSelect;
export type TaskUpdateResult = TaskRow & { nextOccurrence?: TaskRow };

export const taskFilterSchema = pagingSchema.extend({
  status: z.enum(TASK_STATUSES).optional(),
  /** Leaves out finished tasks. */
  open: z.stringbool().optional(),
  projectId: idSchema.optional(),
  dueFrom: dateSchema.optional(),
  dueTo: dateSchema.optional(),
});

export async function listTasks(filter: Partial<z.infer<typeof taskFilterSchema>> = {}) {
  const { limit, offset } = pageOf(filter);
  const { db, own } = await getScope();
  return db
    .select()
    .from(tasks)
    .where(
      and(
        own(tasks),
        filter.status ? eq(tasks.status, filter.status) : undefined,
        filter.open ? ne(tasks.status, "done") : undefined,
        filter.projectId ? eq(tasks.projectId, filter.projectId) : undefined,
        filter.dueFrom ? gte(tasks.dueDate, filter.dueFrom) : undefined,
        filter.dueTo ? lte(tasks.dueDate, filter.dueTo) : undefined,
      ),
    )
    .orderBy(asc(tasks.order), asc(tasks.createdAt), asc(tasks.id))
    .limit(limit)
    .offset(offset)
    .all();
}

export async function getTask(id: string) {
  const { db, own } = await getScope();
  return found(await db.select().from(tasks).where(and(own(tasks), eq(tasks.id, id))).get(), "Task");
}

/** Creates a task at the end of the list unless an order is given. */
export async function createTask(input: z.infer<typeof createTaskSchema>) {
  const scope = await getScope();
  await assertLinked(scope, projects, input.projectId);
  const nextOrder = sql<number>`(SELECT COALESCE(MAX("order") + 1, 0) FROM tasks WHERE tenantId = ${scope.tenantId})`;
  return insertOwn(scope, tasks, (tenantId) =>
    scope.db
      .insert(tasks)
      .values({ ...input, tenantId, order: input.order ?? nextOrder })
      .returning()
      .get(),
  );
}

export async function updateTask(id: string, patch: z.infer<typeof updateTaskSchema>): Promise<TaskUpdateResult> {
  const scope = await getScope();
  const { db, own } = scope;
  const existing = found(await db.select().from(tasks).where(and(own(tasks), eq(tasks.id, id))).get(), "Task");
  await assertLinked(scope, projects, patch.projectId);

  const now = new Date().toISOString();
  const updated = found(
    await db
      .update(tasks)
      .set({ ...patch, updatedAt: now })
      .where(and(own(tasks), eq(tasks.id, id)))
      .returning()
      .get(),
    "Task",
  );

  if (existing.status !== "done" && patch.status === "done" && updated.recurrenceRule !== "none") {
    const nextDueDate = nextRecurrenceDate(updated.recurrenceRule, updated.recurrenceInterval, updated.dueDate);
    const nextOrder = sql<number>`(SELECT COALESCE(MAX("order") + 1, 0) FROM tasks WHERE tenantId = ${scope.tenantId})`;
    try {
      const nextOccurrence = await insertOwn(scope, tasks, (tenantId) =>
        db
          .insert(tasks)
          .values({
            tenantId,
            title: updated.title,
            description: updated.description,
            status: "todo",
            priority: updated.priority,
            dueDate: nextDueDate,
            tags: updated.tags,
            projectId: updated.projectId,
            order: nextOrder,
            recurrenceRule: updated.recurrenceRule,
            recurrenceInterval: updated.recurrenceInterval,
            totalFocusMinutes: 0,
          })
          .returning()
          .get(),
      );
      return { ...updated, nextOccurrence };
    } catch (error) {
      // Revert the completion if spawning the next copy fails (e.g., guest row limit).
      await db
        .update(tasks)
        .set({ status: existing.status, updatedAt: existing.updatedAt })
        .where(and(own(tasks), eq(tasks.id, id)))
        .run();
      throw error;
    }
  }

  return updated;
}

export async function deleteTask(id: string) {
  const { db, own } = await getScope();
  found(await db.delete(tasks).where(and(own(tasks), eq(tasks.id, id))).returning({ id: tasks.id }).get(), "Task");
}
