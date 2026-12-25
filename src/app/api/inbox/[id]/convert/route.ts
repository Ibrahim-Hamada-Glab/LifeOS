import { z } from "zod";
import { handle, readBody } from "@/lib/api";
import { convertToNote, convertToNoteSchema, convertToTask, convertToTaskSchema } from "@/services/inbox";

const convertBodySchema = z.discriminatedUnion("target", [
  convertToTaskSchema.extend({ target: z.literal("task") }),
  convertToNoteSchema.extend({ target: z.literal("note") }),
]);

type Params = { id: string };

export const POST = handle<Params>(async (request, { id }) => {
  const body = await readBody(request, convertBodySchema);
  if (body.target === "task") {
    const { target: _target, ...options } = body;
    return convertToTask(id, options);
  }
  const { target: _target, ...options } = body;
  return convertToNote(id, options);
}, 201);
