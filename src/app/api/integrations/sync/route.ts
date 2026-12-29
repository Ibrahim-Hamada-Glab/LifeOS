import { z } from "zod";
import { handle, readBody } from "@/lib/api";
import { refreshAzureDevOpsIfStale, SYNC_PROVIDERS, syncIntegrations } from "@/services/integrations/sync";

const syncSchema = z.union([
  z.strictObject({ provider: z.enum(SYNC_PROVIDERS).optional() }),
  z.strictObject({ provider: z.literal("azure_devops"), ifStale: z.literal(true) }),
]);

export const POST = handle(async (request) => {
  // Requiring a JSON body keeps other websites from triggering a sync with a plain form.
  const body = await readBody(request, syncSchema);
  if ("ifStale" in body) return refreshAzureDevOpsIfStale();
  return syncIntegrations(body.provider);
});
