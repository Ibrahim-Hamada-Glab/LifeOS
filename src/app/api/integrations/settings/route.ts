import { z } from "zod";
import { handle, readBody } from "@/lib/api";
import { getPublicIntegrationSettings, setIcsUrl } from "@/services/integrations/config";

const patchSchema = z.strictObject({ icsUrl: z.string().max(2000).nullable() });

export const GET = handle(() => getPublicIntegrationSettings());

export const PATCH = handle(async (request) => {
  const { icsUrl } = await readBody(request, patchSchema);
  await setIcsUrl(icsUrl);
  return getPublicIntegrationSettings();
});
