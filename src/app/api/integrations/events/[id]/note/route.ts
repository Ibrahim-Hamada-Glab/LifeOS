import { z } from "zod";
import { handle, readBody } from "@/lib/api";
import { createMeetingNote } from "@/services/integrations/calendar-events";

export const POST = handle<{ id: string }>(async (request, { id }) => {
  await readBody(request, z.strictObject({}));
  return createMeetingNote(id);
});
