import { handle, readBody } from "@/lib/api";
import { deleteProject, getProject, updateProject, updateProjectSchema } from "@/services/projects";

type Params = { id: string };

export const GET = handle<Params>((_request, { id }) => getProject(id));
export const PATCH = handle<Params>(async (request, { id }) => updateProject(id, await readBody(request, updateProjectSchema)));
export const DELETE = handle<Params>((_request, { id }) => deleteProject(id));
