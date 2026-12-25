import { z } from "zod";
import { handle, readBody } from "@/lib/api";
import { MAX_SESSION_TITLE, deleteChatSession, getChatSessionWithMessages, renameChatSession } from "../../_lib/sessions";

type Params = { id: string };

const renameSessionSchema = z.strictObject({
  title: z.string().trim().min(1).max(MAX_SESSION_TITLE),
});

export const GET = handle<Params>((_, { id }) => getChatSessionWithMessages(id));

export const PATCH = handle<Params>(async (request, { id }) => {
  const { title } = await readBody(request, renameSessionSchema);
  return renameChatSession(id, title);
});

export const DELETE = handle<Params>((_, { id }) => deleteChatSession(id));
