import { z } from "zod";
import { handle, readBody } from "@/lib/api";
import { connectAndSyncCalendar } from "@/services/integrations/calendar-events";
import {
  disconnectAzureDevOps,
  disconnectTeams,
  getPublicIntegrationSettings,
  revokeWebhookSecret,
  rotateWebhookSecret,
  saveTeamsConfig,
  setAzureDevOpsWriteBackEnabled,
  setIcsUrl,
} from "@/services/integrations/config";
import { adoStateSettingsSchema } from "@/services/integrations/ado-states";
import { syncPullRequests } from "@/services/integrations/pull-requests";
import { connectAndSyncAzureDevOps, saveAzureDevOpsStateSettings } from "@/services/integrations/work-items";
import { idSchema } from "@/services/validation";

/** The token and the organization come from the server's environment, so a request that sends them is refused. */
const azureDevOpsSchema = z.strictObject({
  project: z.string().max(200),
  targetProjectId: idSchema.nullable(),
});
const teamsSchema = z.strictObject({
  webhookUrl: z.string().max(4000).optional(),
  briefingEnabled: z.boolean(),
});
const patchSchema = z.union([
  z.strictObject({ icsUrl: z.string().max(2000).nullable() }),
  z.strictObject({ azureDevOps: azureDevOpsSchema.nullable() }),
  z.strictObject({ azureDevOpsStates: adoStateSettingsSchema }),
  z.strictObject({ azureDevOpsWriteBack: z.boolean() }),
  /** "rotate" generates a new inbound webhook secret, null revokes it. */
  z.strictObject({ webhookSecret: z.literal("rotate").nullable() }),
  z.strictObject({ teams: teamsSchema.nullable() }),
]);

export const GET = handle(() => getPublicIntegrationSettings());

export const PATCH = handle(async (request) => {
  const patch = await readBody(request, patchSchema);
  if ("webhookSecret" in patch) {
    if (patch.webhookSecret === null) {
      await revokeWebhookSecret();
      return getPublicIntegrationSettings();
    }
    const secret = await rotateWebhookSecret();
    return { ...(await getPublicIntegrationSettings()), secret };
  }
  if ("teams" in patch) {
    await (patch.teams === null ? disconnectTeams() : saveTeamsConfig(patch.teams));
    return getPublicIntegrationSettings();
  }
  if ("azureDevOpsStates" in patch) {
    await saveAzureDevOpsStateSettings(patch.azureDevOpsStates);
    return getPublicIntegrationSettings();
  }
  if ("azureDevOpsWriteBack" in patch) {
    await setAzureDevOpsWriteBackEnabled(patch.azureDevOpsWriteBack);
    return getPublicIntegrationSettings();
  }
  if ("azureDevOps" in patch) {
    if (patch.azureDevOps === null) {
      await disconnectAzureDevOps();
      return getPublicIntegrationSettings();
    }
    const { items } = await connectAndSyncAzureDevOps(patch.azureDevOps);
    const { pullRequests } = await syncPullRequests();
    return { ...(await getPublicIntegrationSettings()), items, pullRequests };
  }
  if (patch.icsUrl === null) {
    await setIcsUrl(null);
    return getPublicIntegrationSettings();
  }
  const { events } = await connectAndSyncCalendar(patch.icsUrl);
  return { ...(await getPublicIntegrationSettings()), events };
});
