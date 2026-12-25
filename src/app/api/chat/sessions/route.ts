import { z } from "zod";
import { handle, readBody, readQuery } from "@/lib/api";
import {
  DEFAULT_SESSION_LIST_LIMIT,
  MAX_SESSION_TITLE,
  countChatSessions,
  createChatSession,
  listChatSessions,
} from "../_lib/sessions";

const createSessionSchema = z.strictObject({
  title: z.string().trim().min(1).max(MAX_SESSION_TITLE).optional(),
});

const listSessionsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(DEFAULT_SESSION_LIST_LIMIT).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

export const GET = handle(async (request) => {
  const query = readQuery(request, listSessionsQuerySchema);
  const limit = query.limit ?? DEFAULT_SESSION_LIST_LIMIT;
  const offset = query.offset ?? 0;
  const sessions = await listChatSessions(limit, offset);
  const totalCount = await countChatSessions();
  return {
    sessions,
    totalCount,
    hasMore: offset + sessions.length < totalCount,
  };
});

export const POST = handle(async (request) => {
  const hasJson = request.headers.get("content-type")?.startsWith("application/json");
  const body = hasJson ? await readBody(request, createSessionSchema) : {};
  return await createChatSession(body.title);
}, 201);
