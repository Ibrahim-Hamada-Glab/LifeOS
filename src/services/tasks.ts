import { and, asc, eq, gte, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { TASK_PRIORITIES, TASK_RECURRENCE_RULES, TASK_STATUSES, projects, tasks } from "@/db/schema";
import { nextRecurrenceDate } from "@/lib/date";
import { MAX_RECURRENCE_INTERVAL } from "@/lib/limits";
import { found, InvalidInputError } from "./errors";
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
  const completedAt = input.status === "done" ? new Date().toISOString() : null;
  return insertOwn(scope, tasks, (tenantId) =>
    scope.db
      .insert(tasks)
      .values({ ...input, tenantId, completedAt, order: input.order ?? nextOrder })
      .returning()
      .get(),
  );
}

const MAX_CAS_ATTEMPTS = 5;

export async function updateTask(id: string, patch: z.infer<typeof updateTaskSchema>): Promise<TaskUpdateResult> {
  const scope = await getScope();
  const { db, own } = scope;
  await assertLinked(scope, projects, patch.projectId);

  if (patch.status !== "done") {
    const reopened = patch.status ? { completedAt: null } : {};
    const row = await db
      .update(tasks)
      .set({ ...patch, ...reopened, updatedAt: new Date().toISOString() })
      .where(and(own(tasks), eq(tasks.id, id)))
      .returning()
      .get();
    return found(row, "Task");
  }

  // Run non-done -> done recurrence spawning inside one atomic db.batch transaction so concurrent
  // updates never deadlock libSQL, never double-spawn, and roll back cleanly on guest row limits.
  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt += 1) {
    const existing = found(
      await db
        .select({
          status: tasks.status,
          recurrenceRule: tasks.recurrenceRule,
          recurrenceInterval: tasks.recurrenceInterval,
          dueDate: tasks.dueDate,
        })
        .from(tasks)
        .where(and(own(tasks), eq(tasks.id, id)))
        .get(),
      "Task",
    );
    const effectiveRule = patch.recurrenceRule ?? existing.recurrenceRule;
    const effectiveInterval = patch.recurrenceInterval ?? existing.recurrenceInterval;
    const effectiveDueDate = patch.dueDate !== undefined ? patch.dueDate : existing.dueDate;
    const now = new Date().toISOString();
    // Finishing a task that is already done keeps its first completion date.
    const completedAt = sql`COALESCE(${tasks.completedAt}, ${now})`;

    const matchesSchedule = and(
      eq(tasks.recurrenceRule, existing.recurrenceRule),
      eq(tasks.recurrenceInterval, existing.recurrenceInterval),
      sql`${tasks.dueDate} IS ${existing.dueDate}`,
    );

    if (effectiveRule === "none" || existing.status === "done") {
      // Guard against a concurrent edit turning this task into a recurring non-done task before our write.
      const updated = await db
        .update(tasks)
        .set({ ...patch, completedAt, updatedAt: now })
        .where(
          and(
            own(tasks),
            eq(tasks.id, id),
            existing.status === "done" ? eq(tasks.status, "done") : matchesSchedule,
          ),
        )
        .returning()
        .get();
      if (updated) return updated;
      continue;
    }

    const nextDueDate = nextRecurrenceDate(effectiveRule, effectiveInterval, effectiveDueDate);
    const nextId = crypto.randomUUID();
    const nextOrder = sql<number>`(SELECT COALESCE(MAX("order") + 1, 0) FROM tasks WHERE tenantId = ${scope.tenantId})`;
    const nextTitle = patch.title !== undefined ? sql`${patch.title}` : tasks.title;
    const nextDescription = patch.description !== undefined ? sql`${patch.description}` : tasks.description;
    const nextPriority = patch.priority !== undefined ? sql`${patch.priority}` : tasks.priority;
    const nextTagsJson = patch.tags !== undefined ? sql`${JSON.stringify(patch.tags)}` : tasks.tags;
    const nextProjectId = patch.projectId !== undefined ? sql`${patch.projectId}` : tasks.projectId;

    const [, updatedRows, spawnedRows] = await insertOwn(scope, tasks, (tenantId) =>
      db.batch([
        // Statement 1 runs first: if a guest is at MAX_GUEST_ROWS, tenantId evaluates to NULL and
        // aborts the entire batch transaction before Statement 2 mutates the original task.
        db.run(sql`
          INSERT INTO tasks (
            id, tenantId, title, description, status, priority, dueDate, tagsJson,
            projectId, "order", recurrenceRule, recurrenceInterval, totalFocusMinutes, createdAt, updatedAt
          )
          SELECT
            ${nextId}, ${tenantId}, ${nextTitle}, ${nextDescription}, 'todo', ${nextPriority}, ${nextDueDate}, ${nextTagsJson},
            ${nextProjectId}, ${nextOrder}, ${effectiveRule}, ${effectiveInterval}, 0, ${now}, ${now}
          FROM tasks
          WHERE ${and(own(tasks), eq(tasks.id, id), ne(tasks.status, "done"), matchesSchedule)}
        `),
        db
          .update(tasks)
          .set({ ...patch, completedAt, updatedAt: now })
          .where(and(own(tasks), eq(tasks.id, id), matchesSchedule))
          .returning(),
        db.select().from(tasks).where(and(own(tasks), eq(tasks.id, nextId))),
      ]),
    );

    const updated = updatedRows.at(0);
    if (updated) {
      const nextOccurrence = spawnedRows.at(0);
      return nextOccurrence ? { ...updated, nextOccurrence } : updated;
    }
  }

  // Repeated concurrent schedule changes exhausted retries; fail loudly instead of silently dropping the patch.
  found(await db.select({ id: tasks.id }).from(tasks).where(and(own(tasks), eq(tasks.id, id))).get(), "Task");
  throw new InvalidInputError("Task changed while updating. Try again", "unexpected");
}

export async function deleteTask(id: string) {
  const { db, own } = await getScope();
  found(await db.delete(tasks).where(and(own(tasks), eq(tasks.id, id))).returning({ id: tasks.id }).get(), "Task");
}
