import { cache } from "react";
import { OWNER_TENANT } from "@/db/schema";
import { findTenantId, runAsTenant } from "@/lib/tenant";
import { GuestEndedError } from "@/services/errors";
import { DEFAULT_SETTINGS, getSettings, type AppSettings } from "@/services/settings";
import { createI18n, NAMESPACES, type Namespace } from "./create-i18n";
import type { Language } from "./languages";
import { loadResources } from "./load";

export const getServerSettings = cache(async (): Promise<{ tenantId: string; settings: AppSettings }> => {
  // The login page has no tenant yet and keeps the owner's theme and language.
  const tenantId = (await findTenantId()) ?? OWNER_TENANT;
  const settings = await runAsTenant(tenantId, getSettings).catch((error) => {
    if (error instanceof GuestEndedError) return DEFAULT_SETTINGS;
    throw error;
  });
  return { tenantId, settings };
});

export async function getServerLanguage(): Promise<Language> {
  const { settings } = await getServerSettings();
  return settings.language;
}

const getServerI18n = cache(async () => {
  const language = await getServerLanguage();
  const resources = await loadResources(language);
  return { language, i18n: createI18n(language, resources) };
});

export async function getServerT<N extends Namespace | readonly Namespace[] = typeof NAMESPACES>(ns?: N) {
  const { language, i18n } = await getServerI18n();
  return i18n.getFixedT(language, (ns ?? NAMESPACES) as N);
}
