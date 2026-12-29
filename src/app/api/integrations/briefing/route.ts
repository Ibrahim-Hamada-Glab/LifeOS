import { z } from "zod";
import { handle, readBody } from "@/lib/api";
import { sendBriefing } from "@/services/integrations/teams-outbound";

export const POST = handle(async (request) => {
  // Requiring a JSON body keeps other websites from sending it with a plain form.
  await readBody(request, z.strictObject({}));
  return sendBriefing();
});
