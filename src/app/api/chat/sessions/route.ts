import { z } from "zod";
import { handle, readBody } from "@/lib/api";
import { MAX_SESSION_TITLE, createChatSession, listChatSessions } from "../_lib/sessions";

const createSessionSchema = z.strictObject({
  title: z.string().trim().min(1).max(MAX_SESSION_TITLE).optional(),
});

export const GET = handle(() => listChatSessions());

export const POST = handle(async (request) => {
  const hasJson = request.headers.get("content-type")?.startsWith("application/json");
  const body = hasJson ? await readBody(request, createSessionSchema) : {};
  return createChatSession(body.title);
}, 201);
