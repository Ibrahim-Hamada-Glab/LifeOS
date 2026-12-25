import { and, desc, eq, gte, isNotNull, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { FOCUS_MODES, focusSessions, tasks } from "@/db/schema";
import { addDays, localDayRangeUtc, todayLocal } from "@/lib/date";
import { MAX_FOCUS_MINUTES } from "@/lib/limits";
import { assertLinked, getScope, insertOwn } from "./scope";
import { dateSchema, idSchema, pageOf, pagingSchema } from "./validation";

export const createFocusSessionSchema = z
  .strictObject({
    taskId: idSchema.nullable().optional(),
    durationMinutes: z.number().int().min(1).max(MAX_FOCUS_MINUTES),
    mode: z.enum(FOCUS_MODES).default("focus"),
    startedAt: z.iso.datetime(),
    completedAt: z.iso.datetime().optional(),
  })
  .refine(
    (input) => !input.completedAt || Date.parse(input.completedAt) >= Date.parse(input.startedAt),
    "completedAt must not be earlier than startedAt",
  );

export const focusFilterSchema = pagingSchema.extend({
  taskId: idSchema.optional(),
  mode: z.enum(FOCUS_MODES).optional(),
  date: dateSchema.optional(),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
});

export const focusStatsQuerySchema = z.object({
  date: dateSchema.optional(),
});

export type FocusSessionRow = typeof focusSessions.$inferSelect;
export type CreatedFocusSession = FocusSessionRow & { taskTotalFocusMinutes: number | null };

export type FocusStats = {
  date: string;
  todayMinutes: number;
  todaySessions: number;
  weekMinutes: number;
  weekSessions: number;
  totalMinutes: number;
  totalSessions: number;
  topTasks: Array<{ taskId: string; title: string; minutes: number }>;
};

const TOP_TASKS_LIMIT = 5;

export async function createFocusSession(input: z.infer<typeof createFocusSessionSchema>): Promise<CreatedFocusSession> {
  const scope = await getScope();
  await assertLinked(scope, tasks, input.taskId);
  // Normalize timestamps to fixed-width UTC ISO-8601 (3 ms digits) for exact lexicographical range queries.
  const startedAt = new Date(input.startedAt).toISOString();
  const completedAt = input.completedAt ? new Date(input.completedAt).toISOString() : new Date().toISOString();

  const session = await insertOwn(scope, focusSessions, (tenantId) =>
    scope.db
      .insert(focusSessions)
      .values({
        tenantId,
        taskId: input.taskId ?? null,
        durationMinutes: input.durationMinutes,
        mode: input.mode,
        startedAt,
        completedAt,
      })
      .returning()
      .get(),
  );

  if (session.mode === "focus" && session.taskId) {
    const updatedTask = await scope.db
      .update(tasks)
      .set({
        totalFocusMinutes: sql`${tasks.totalFocusMinutes} + ${session.durationMinutes}`,
        updatedAt: new Date().toISOString(),
      })
      .where(and(scope.own(tasks), eq(tasks.id, session.taskId)))
      .returning({ totalFocusMinutes: tasks.totalFocusMinutes })
      .get();
    return { ...session, taskTotalFocusMinutes: updatedTask?.totalFocusMinutes ?? null };
  }

  return { ...session, taskTotalFocusMinutes: null };
}

export async function listFocusSessions(filter: Partial<z.infer<typeof focusFilterSchema>> = {}) {
  const { limit, offset } = pageOf(filter);
  const { db, own } = await getScope();

  const dateRange = filter.date ? localDayRangeUtc(filter.date) : null;
  const fromIso = dateRange ? dateRange.startIso : filter.from ? localDayRangeUtc(filter.from).startIso : undefined;
  const toIso = dateRange ? dateRange.endIso : filter.to ? localDayRangeUtc(filter.to).endIso : undefined;

  return db
    .select()
    .from(focusSessions)
    .where(
      and(
        own(focusSessions),
        filter.taskId ? eq(focusSessions.taskId, filter.taskId) : undefined,
        filter.mode ? eq(focusSessions.mode, filter.mode) : undefined,
        fromIso ? gte(focusSessions.completedAt, fromIso) : undefined,
        toIso ? lt(focusSessions.completedAt, toIso) : undefined,
      ),
    )
    .orderBy(desc(focusSessions.completedAt), desc(focusSessions.id))
    .limit(limit)
    .offset(offset)
    .all();
}

/** Returns total logged focus minutes (excluding breaks) for a local YYYY-MM-DD date. */
export async function getTodayFocusMinutes(date: string = todayLocal()): Promise<number> {
  const { db, own } = await getScope();
  const { startIso, endIso } = localDayRangeUtc(date);
  const row = await db
    .select({ total: sql<number>`COALESCE(SUM(${focusSessions.durationMinutes}), 0)` })
    .from(focusSessions)
    .where(
      and(
        own(focusSessions),
        eq(focusSessions.mode, "focus"),
        gte(focusSessions.completedAt, startIso),
        lt(focusSessions.completedAt, endIso),
      ),
    )
    .get();
  return Number(row?.total ?? 0);
}

/** Aggregated focus time summary for Dashboard, AI Chat, and MCP tools. */
export async function getFocusStats(date: string = todayLocal()): Promise<FocusStats> {
  const { db, own } = await getScope();
  const { startIso: todayStart, endIso: todayEnd } = localDayRangeUtc(date);
  const weekStart = localDayRangeUtc(addDays(date, -6)).startIso;

  const focusOnly = and(own(focusSessions), eq(focusSessions.mode, "focus"));
  const aggregate = {
    minutes: sql<number>`COALESCE(SUM(${focusSessions.durationMinutes}), 0)`,
    sessions: sql<number>`COUNT(*)`,
  };

  const [todayRows, weekRows, totalRows, topTaskRows] = await db.batch([
    db
      .select(aggregate)
      .from(focusSessions)
      .where(and(focusOnly, gte(focusSessions.completedAt, todayStart), lt(focusSessions.completedAt, todayEnd))),
    db
      .select(aggregate)
      .from(focusSessions)
      .where(and(focusOnly, gte(focusSessions.completedAt, weekStart), lt(focusSessions.completedAt, todayEnd))),
    db.select(aggregate).from(focusSessions).where(focusOnly),
    db
      .select({
        taskId: tasks.id,
        title: tasks.title,
        minutes: sql<number>`COALESCE(SUM(${focusSessions.durationMinutes}), 0)`,
      })
      .from(focusSessions)
      .innerJoin(tasks, and(eq(focusSessions.taskId, tasks.id), own(tasks)))
      .where(
        and(
          focusOnly,
          isNotNull(focusSessions.taskId),
          gte(focusSessions.completedAt, weekStart),
          lt(focusSessions.completedAt, todayEnd),
        ),
      )
      .groupBy(tasks.id, tasks.title)
      .orderBy(desc(sql`SUM(${focusSessions.durationMinutes})`))
      .limit(TOP_TASKS_LIMIT),
  ]);

  const todayRow = todayRows[0];
  const weekRow = weekRows[0];
  const totalRow = totalRows[0];

  return {
    date,
    todayMinutes: Number(todayRow?.minutes ?? 0),
    todaySessions: Number(todayRow?.sessions ?? 0),
    weekMinutes: Number(weekRow?.minutes ?? 0),
    weekSessions: Number(weekRow?.sessions ?? 0),
    totalMinutes: Number(totalRow?.minutes ?? 0),
    totalSessions: Number(totalRow?.sessions ?? 0),
    topTasks: topTaskRows.map((row) => ({
      taskId: row.taskId,
      title: row.title,
      minutes: Number(row.minutes ?? 0),
    })),
  };
}
