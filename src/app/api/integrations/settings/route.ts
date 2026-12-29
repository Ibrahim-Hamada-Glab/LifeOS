import { z } from "zod";
import { handle, readBody } from "@/lib/api";
import { connectAndSyncCalendar } from "@/services/integrations/calendar-events";
import { disconnectAzureDevOps, getPublicIntegrationSettings, setIcsUrl } from "@/services/integrations/config";
import { connectAndSyncAzureDevOps } from "@/services/integrations/work-items";
import { idSchema } from "@/services/validation";

const azureDevOpsSchema = z.strictObject({
  orgUrl: z.string().max(500),
  project: z.string().max(200),
  pat: z.string().max(600),
  targetProjectId: idSchema.nullable(),
});
const patchSchema = z.union([
  z.strictObject({ icsUrl: z.string().max(2000).nullable() }),
  z.strictObject({ azureDevOps: azureDevOpsSchema.nullable() }),
]);

export const GET = handle(() => getPublicIntegrationSettings());

export const PATCH = handle(async (request) => {
  const patch = await readBody(request, patchSchema);
  if ("azureDevOps" in patch) {
    if (patch.azureDevOps === null) {
      await disconnectAzureDevOps();
      return getPublicIntegrationSettings();
    }
    const { items } = await connectAndSyncAzureDevOps(patch.azureDevOps);
    return { ...(await getPublicIntegrationSettings()), items };
  }
  if (patch.icsUrl === null) {
    await setIcsUrl(null);
    return getPublicIntegrationSettings();
  }
  const { events } = await connectAndSyncCalendar(patch.icsUrl);
  return { ...(await getPublicIntegrationSettings()), events };
});
