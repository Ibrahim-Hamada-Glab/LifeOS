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

export async function GET(request: Request): Promise<Response> {
  try {
    const query = readQuery(request, listSessionsQuerySchema);
    const limit = query.limit ?? DEFAULT_SESSION_LIST_LIMIT;
    const offset = query.offset ?? 0;
    const rows = listChatSessions(limit, offset);
    const total = countChatSessions();
    const hasMore = offset + rows.length < total;
    return Response.json(rows, {
      headers: {
        "X-Total-Count": String(total),
        "X-Has-More": String(hasMore),
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return Response.json({ error: z.prettifyError(error) }, { status: 400 });
    }
    console.error(error);
    return Response.json({ error: "Could not list chat sessions" }, { status: 500 });
  }
}

export const POST = handle(async (request) => {
  const hasJson = request.headers.get("content-type")?.startsWith("application/json");
  const body = hasJson ? await readBody(request, createSessionSchema) : {};
  return createChatSession(body.title);
}, 201);
