import { handle, readBody } from "@/lib/api";
import { getSettings, updateSettings, updateSettingsSchema } from "@/services/settings";

export const GET = handle(() => getSettings());
export const PATCH = handle(async (request) => updateSettings(await readBody(request, updateSettingsSchema)));
