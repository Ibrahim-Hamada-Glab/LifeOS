import { z } from "zod";
import { handle, readBody } from "@/lib/api";
import { requestReplyStop } from "../../../_lib/sessions";

const stopSchema = z.strictObject({});

/** Asks the running reply of a chat to stop. It ends within about a second and keeps its progress. */
export const POST = handle<{ id: string }>(async (request, { id }) => {
  await readBody(request, stopSchema);
  await requestReplyStop(id);
});
