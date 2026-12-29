import { InvalidInputError } from "@/services/errors";
import { syncCalendar } from "./calendar-events";
import { getAzureDevOpsConfig, getIcsUrl } from "./config";
import { syncAzureDevOps } from "./work-items";

export const SYNC_PROVIDERS = ["outlook", "azure_devops"] as const;
export type SyncProvider = (typeof SYNC_PROVIDERS)[number];

/** Syncs one provider, or every connected one. One that fails does not stop the others. */
export async function syncIntegrations(provider?: SyncProvider) {
  const wanted = provider
    ? [provider]
    : [
        ...((await getIcsUrl()) ? (["outlook"] as const) : []),
        ...((await getAzureDevOpsConfig()).config ? (["azure_devops"] as const) : []),
      ];
  if (wanted.length === 0) throw new InvalidInputError("Nothing is connected yet", "integrationsNotConfigured");

  const [outlook, azureDevOps] = await Promise.allSettled([
    wanted.includes("outlook") ? syncCalendar() : undefined,
    wanted.includes("azure_devops") ? syncAzureDevOps() : undefined,
  ]);
  if (outlook.status === "rejected") throw outlook.reason;
  if (azureDevOps.status === "rejected") throw azureDevOps.reason;
  return { outlook: outlook.value, azureDevOps: azureDevOps.value };
}
