import { handle, readBody, readQuery } from "@/lib/api";
import { createProject, createProjectSchema, listProjects, projectFilterSchema } from "@/services/projects";

export const GET = handle((request) => listProjects(readQuery(request, projectFilterSchema)));
export const POST = handle(async (request) => createProject(await readBody(request, createProjectSchema)), 201);
