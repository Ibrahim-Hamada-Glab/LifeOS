import { and, asc, eq, gte, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { TASK_PRIORITIES, TASK_STATUSES, projects, tasks } from "@/db/schema";
import { found } from "./errors";
import { assertLinked, assertRoom, getScope } from "./scope";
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
});
export const updateTaskSchema = patchOf(createTaskSchema);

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
  await assertRoom(scope, tasks);
  const { db, tenantId } = scope;
  const nextOrder = sql<number>`(SELECT COALESCE(MAX("order") + 1, 0) FROM tasks WHERE tenantId = ${tenantId})`;
  return db
    .insert(tasks)
    .values({ ...input, tenantId, order: input.order ?? nextOrder })
    .returning()
    .get();
}

export async function updateTask(id: string, patch: z.infer<typeof updateTaskSchema>) {
  const scope = await getScope();
  await assertLinked(scope, projects, patch.projectId);
  const { db, own } = scope;
  const row = await db
    .update(tasks)
    .set({ ...patch, updatedAt: new Date().toISOString() })
    .where(and(own(tasks), eq(tasks.id, id)))
    .returning()
    .get();
  return found(row, "Task");
}

export async function deleteTask(id: string) {
  const { db, own } = await getScope();
  found(await db.delete(tasks).where(and(own(tasks), eq(tasks.id, id))).returning({ id: tasks.id }).get(), "Task");
}
