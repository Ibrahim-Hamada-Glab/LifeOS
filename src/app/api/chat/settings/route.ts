import { handle, readBody } from "@/lib/api";
import { getPublicAiSettings, updateAiSettings, updateAiSettingsSchema } from "../_lib/settings";

export const GET = handle(() => getPublicAiSettings());

export const PATCH = handle(async (request) => {
  const patch = await readBody(request, updateAiSettingsSchema);
  return await updateAiSettings(patch);
});
