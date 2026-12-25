import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { PROJECT_STATUSES, projects } from "@/db/schema";
import { found } from "./errors";
import { colorSchema, dateSchema, pageOf, pagingSchema, patchOf, titleSchema } from "./validation";

export const createProjectSchema = z.strictObject({
  title: titleSchema,
  description: z.string().optional(),
  color: colorSchema.optional(),
  status: z.enum(PROJECT_STATUSES).optional(),
  targetDate: dateSchema.nullable().optional(),
});
export const updateProjectSchema = patchOf(createProjectSchema);

export const projectFilterSchema = pagingSchema.extend({ status: z.enum(PROJECT_STATUSES).optional() });

export async function listProjects(filter: Partial<z.infer<typeof projectFilterSchema>> = {}) {
  const { limit, offset } = pageOf(filter);
  const db = await getDb();
  return db
    .select()
    .from(projects)
    .where(filter.status ? eq(projects.status, filter.status) : undefined)
    .orderBy(desc(projects.createdAt), desc(projects.id))
    .limit(limit)
    .offset(offset)
    .all();
}

export async function getProject(id: string) {
  const db = await getDb();
  return found(await db.select().from(projects).where(eq(projects.id, id)).get(), "Project");
}

export async function createProject(input: z.infer<typeof createProjectSchema>) {
  const db = await getDb();
  return db.insert(projects).values(input).returning().get();
}

export async function updateProject(id: string, patch: z.infer<typeof updateProjectSchema>) {
  const db = await getDb();
  return found(await db.update(projects).set(patch).where(eq(projects.id, id)).returning().get(), "Project");
}

/** Deletes a project. Its tasks and pages stay, unlinked (ON DELETE SET NULL). */
export async function deleteProject(id: string) {
  const db = await getDb();
  found(await db.delete(projects).where(eq(projects.id, id)).returning({ id: projects.id }).get(), "Project");
}
