import { z } from "zod";
import { handle, readBody } from "@/lib/api";
import { connectAndSyncCalendar } from "@/services/integrations/calendar-events";
import { getPublicIntegrationSettings, setIcsUrl } from "@/services/integrations/config";

const patchSchema = z.strictObject({ icsUrl: z.string().max(2000).nullable() });

export const GET = handle(() => getPublicIntegrationSettings());

export const PATCH = handle(async (request) => {
  const { icsUrl } = await readBody(request, patchSchema);
  if (icsUrl === null) {
    await setIcsUrl(null);
    return getPublicIntegrationSettings();
  }
  const { events } = await connectAndSyncCalendar(icsUrl);
  return { ...(await getPublicIntegrationSettings()), events };
});
