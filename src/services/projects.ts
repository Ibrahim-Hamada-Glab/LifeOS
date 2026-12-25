import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { PROJECT_STATUSES, projects } from "@/db/schema";
import { found } from "./errors";
import { colorSchema, dateSchema, patchOf, titleSchema } from "./validation";

export const createProjectSchema = z.strictObject({
  title: titleSchema,
  description: z.string().optional(),
  color: colorSchema.optional(),
  status: z.enum(PROJECT_STATUSES).optional(),
  targetDate: dateSchema.nullable().optional(),
});
export const updateProjectSchema = patchOf(createProjectSchema);

export function listProjects() {
  return getDb().select().from(projects).orderBy(desc(projects.createdAt)).all();
}

export function getProject(id: string) {
  return found(getDb().select().from(projects).where(eq(projects.id, id)).get(), "Project");
}

export function createProject(input: z.infer<typeof createProjectSchema>) {
  return getDb().insert(projects).values(input).returning().get();
}

export function updateProject(id: string, patch: z.infer<typeof updateProjectSchema>) {
  return found(getDb().update(projects).set(patch).where(eq(projects.id, id)).returning().get(), "Project");
}

/** Deletes a project. Its tasks and pages stay, unlinked (ON DELETE SET NULL). */
export function deleteProject(id: string) {
  found(getDb().delete(projects).where(eq(projects.id, id)).returning({ id: projects.id }).get(), "Project");
}
