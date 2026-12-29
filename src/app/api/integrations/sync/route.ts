import { z } from "zod";
import { handle, readBody } from "@/lib/api";
import { SYNC_PROVIDERS, syncIntegrations } from "@/services/integrations/sync";

const syncSchema = z.strictObject({ provider: z.enum(SYNC_PROVIDERS).optional() });

export const POST = handle(async (request) => {
  // Requiring a JSON body keeps other websites from triggering a sync with a plain form.
  const { provider } = await readBody(request, syncSchema);
  return syncIntegrations(provider);
});
