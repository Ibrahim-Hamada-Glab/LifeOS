import { z } from "zod";
import { handle, readBody } from "@/lib/api";
import { syncCalendar } from "@/services/integrations/calendar-events";

export const POST = handle(async (request) => {
  // The empty JSON body keeps other websites from triggering a sync with a plain form.
  await readBody(request, z.strictObject({}));
  return syncCalendar();
});
