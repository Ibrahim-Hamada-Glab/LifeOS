import { handle, readBody } from "@/lib/api";
import { createProject, createProjectSchema, listProjects } from "@/services/projects";

export const GET = handle(() => listProjects());
export const POST = handle(async (request) => createProject(await readBody(request, createProjectSchema)), 201);
