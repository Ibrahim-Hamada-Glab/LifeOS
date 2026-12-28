import { asc, eq, getTableColumns } from "drizzle-orm";
import { z } from "zod";
import { brokenConstraint } from "@/db/errors";
import { lessons } from "@/db/schema";
import { MAX_LESSON_CHARS } from "@/lib/limits";
import { found, InvalidInputError } from "./errors";
import { getOwnerDb } from "./scope";
import { lessonSlugSchema, pageOf, patchOf, titleSchema, type Paging } from "./validation";

const lessonFields = z.strictObject({
  title: titleSchema,
  html: z.string().min(1).max(MAX_LESSON_CHARS),
});
export const createLessonSchema = lessonFields.extend({ slug: lessonSlugSchema });
/** Without the slug, because links in notes depend on it. */
export const updateLessonSchema = patchOf(lessonFields);

const { html: _html, ...summaryColumns } = getTableColumns(lessons);

/** Lists lessons by title, without their HTML. */
export async function listLessons(paging: Paging = {}) {
  const { limit, offset } = pageOf(paging);
  const db = await getOwnerDb();
  return db
    .select(summaryColumns)
    .from(lessons)
    .orderBy(asc(lessons.title), asc(lessons.slug))
    .limit(limit)
    .offset(offset)
    .all();
}
export type LessonSummary = Awaited<ReturnType<typeof listLessons>>[number];

export async function getLesson(slug: string) {
  const db = await getOwnerDb();
  return found(await db.select().from(lessons).where(eq(lessons.slug, slug)).get(), "Lesson");
}

/** Everything but the HTML, or null when there is no such lesson. */
export async function findLessonSummary(slug: string): Promise<LessonSummary | null> {
  const db = await getOwnerDb();
  return (await db.select(summaryColumns).from(lessons).where(eq(lessons.slug, slug)).get()) ?? null;
}

export async function createLesson(input: z.infer<typeof createLessonSchema>): Promise<LessonSummary> {
  const db = await getOwnerDb();
  try {
    return await db.insert(lessons).values(input).returning(summaryColumns).get();
  } catch (error) {
    if (brokenConstraint(error) !== "unique") throw error;
    throw new InvalidInputError("A lesson with this slug already exists. Update it, or choose another slug", "duplicate");
  }
}

export async function updateLesson(slug: string, patch: z.infer<typeof updateLessonSchema>): Promise<LessonSummary> {
  const db = await getOwnerDb();
  const row = await db
    .update(lessons)
    .set({ ...patch, updatedAt: new Date().toISOString() })
    .where(eq(lessons.slug, slug))
    .returning(summaryColumns)
    .get();
  return found(row, "Lesson");
}

export async function deleteLesson(slug: string): Promise<void> {
  const db = await getOwnerDb();
  found(await db.delete(lessons).where(eq(lessons.slug, slug)).returning({ slug: lessons.slug }).get(), "Lesson");
}
