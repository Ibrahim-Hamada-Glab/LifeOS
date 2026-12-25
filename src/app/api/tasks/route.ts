import { handle, readBody, readQuery } from "@/lib/api";
import { createTask, createTaskSchema, listTasks, taskFilterSchema } from "@/services/tasks";

export const GET = handle((request) => listTasks(readQuery(request, taskFilterSchema)));
export const POST = handle(async (request) => createTask(await readBody(request, createTaskSchema)), 201);
