import { handle, readBody } from "@/lib/api";
import { deleteTask, getTask, updateTask, updateTaskSchema } from "@/services/tasks";

type Params = { id: string };

export const GET = handle<Params>((_request, { id }) => getTask(id));
export const PATCH = handle<Params>(async (request, { id }) => updateTask(id, await readBody(request, updateTaskSchema)));
export const DELETE = handle<Params>((_request, { id }) => deleteTask(id));
