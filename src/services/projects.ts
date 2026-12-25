import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { PROJECT_STATUSES, projects } from "@/db/schema";
import { found } from "./errors";
import { assertRoom, getScope } from "./scope";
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
  const { db, own } = await getScope();
  return db
    .select()
    .from(projects)
    .where(and(own(projects), filter.status ? eq(projects.status, filter.status) : undefined))
    .orderBy(desc(projects.createdAt), desc(projects.id))
    .limit(limit)
    .offset(offset)
    .all();
}

export async function getProject(id: string) {
  const { db, own } = await getScope();
  return found(await db.select().from(projects).where(and(own(projects), eq(projects.id, id))).get(), "Project");
}

export async function createProject(input: z.infer<typeof createProjectSchema>) {
  const scope = await getScope();
  await assertRoom(scope, projects);
  const { db, tenantId } = scope;
  return db.insert(projects).values({ ...input, tenantId }).returning().get();
}

export async function updateProject(id: string, patch: z.infer<typeof updateProjectSchema>) {
  const { db, own } = await getScope();
  return found(await db.update(projects).set(patch).where(and(own(projects), eq(projects.id, id))).returning().get(), "Project");
}

/** Deletes a project. Its tasks and pages stay, unlinked (ON DELETE SET NULL). */
export async function deleteProject(id: string) {
  const { db, own } = await getScope();
  found(await db.delete(projects).where(and(own(projects), eq(projects.id, id))).returning({ id: projects.id }).get(), "Project");
}
