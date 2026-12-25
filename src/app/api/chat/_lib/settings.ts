import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { getOwnerDb } from "@/services/scope";
import { OWNER_TENANT, settings } from "@/db/schema";
import {
  AI_PROVIDERS,
  AI_PROVIDER_DEFAULTS,
  isHttpUrl,
  type AiProvider,
  type AiSettingsRecord,
  type PublicAiSettings,
  type PublicProviderConfig,
} from "./types";

const SETTING_KEYS = ["aiProvider", "aiModel", "aiApiKey", "aiBaseUrl", "aiProviderConfigs"] as const;

const OFFICIAL_PROVIDER_HOSTS: Record<AiProvider, string> = {
  anthropic: "api.anthropic.com",
  google: "generativelanguage.googleapis.com",
  openai: "api.openai.com",
};

type ProviderConfigEntry = {
  model?: string;
  baseUrl?: string;
  apiKey?: string;
};

type ProviderConfigMap = Partial<Record<AiProvider, ProviderConfigEntry>>;

export const updateAiSettingsSchema = z
  .strictObject({
    provider: z.enum(AI_PROVIDERS).optional(),
    model: z.string().trim().max(200).optional(),
    apiKey: z.string().trim().max(500).optional(),
    baseUrl: z
      .string()
      .trim()
      .max(500)
      .refine(isHttpUrl, "Base URL must start with http:// or https://")
      .optional(),
    clearApiKey: z.boolean().optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0, "Send at least one field to update");

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) return "••••••••";
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

/** Extracts normalized host (`hostname:port`) for comparing endpoint origins when scoping keys. */
function extractHostKey(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.host}`.toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
}

/** True only when baseUrl uses HTTPS on the provider's official host (so env keys never leak over HTTP or to other hosts). */
export function isOfficialProviderBaseUrl(provider: AiProvider, baseUrl: string): boolean {
  const target = baseUrl.trim() || AI_PROVIDER_DEFAULTS[provider].defaultBaseUrl;
  try {
    const parsed = new URL(target);
    return parsed.protocol === "https:" && parsed.hostname.toLowerCase() === OFFICIAL_PROVIDER_HOSTS[provider];
  } catch {
    return false;
  }
}

function getScopedEnvApiKey(provider: AiProvider, baseUrl: string): string {
  if (!isOfficialProviderBaseUrl(provider, baseUrl)) return "";
  if (provider === "anthropic") return process.env.ANTHROPIC_API_KEY?.trim() ?? "";
  if (provider === "google") return (process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY)?.trim() ?? "";
  return process.env.OPENAI_API_KEY?.trim() ?? "";
}

/** Checks that the active provider configuration is ready before persisting a user turn. */
export function validateProviderReady(config: AiSettingsRecord): string | null {
  if (!config.model.trim()) {
    return "No AI model is configured. Choose a model in AI Settings.";
  }
  if (config.provider === "anthropic" && !config.apiKey) {
    return "Anthropic API key is missing. Add your API key in AI Settings.";
  }
  if (config.provider === "google" && !config.apiKey) {
    return "Google Gemini API key is missing. Add your API key in AI Settings.";
  }
  if (config.provider === "openai" && isOfficialProviderBaseUrl("openai", config.baseUrl) && !config.apiKey) {
    return "OpenAI API key is missing. Add your API key or switch Base URL to local Ollama in AI Settings.";
  }
  return null;
}

function parseJsonSafe(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

async function readRawRows(): Promise<Record<string, unknown>> {
  const db = await getOwnerDb();
  const rows = await db
    .select()
    .from(settings)
    .where(and(eq(settings.tenantId, OWNER_TENANT), inArray(settings.key, [...SETTING_KEYS])))
    .all();
  return Object.fromEntries(rows.map((row) => [row.key, parseJsonSafe(row.value)]));
}

function parseProvider(value: unknown): AiProvider {
  return typeof value === "string" && (AI_PROVIDERS as readonly string[]).includes(value)
    ? (value as AiProvider)
    : "anthropic";
}

function parseProviderConfigs(value: unknown): ProviderConfigMap {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const map: ProviderConfigMap = {};
  for (const provider of AI_PROVIDERS) {
    const raw = (value as Record<string, unknown>)[provider];
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const entry = raw as Record<string, unknown>;
      map[provider] = {
        model: typeof entry.model === "string" ? entry.model : undefined,
        baseUrl: typeof entry.baseUrl === "string" ? entry.baseUrl : undefined,
        apiKey: typeof entry.apiKey === "string" ? entry.apiKey : undefined,
      };
    }
  }
  return map;
}

/** Reads the active AI settings (including raw API key) for server-side LLM requests. */
export async function getAiSettings(): Promise<AiSettingsRecord> {
  const raw = await readRawRows();
  const provider = parseProvider(raw.aiProvider);
  const defaults = AI_PROVIDER_DEFAULTS[provider];
  const configs = parseProviderConfigs(raw.aiProviderConfigs);
  const perProvider = configs[provider];

  const model =
    (typeof raw.aiModel === "string" && raw.aiModel.trim()) ||
    perProvider?.model?.trim() ||
    defaults.defaultModel;
  const baseUrl =
    (typeof raw.aiBaseUrl === "string" && raw.aiBaseUrl.trim()) ||
    perProvider?.baseUrl?.trim() ||
    defaults.defaultBaseUrl;
  const savedKey =
    typeof raw.aiApiKey === "string"
      ? raw.aiApiKey.trim()
      : (perProvider?.apiKey?.trim() ?? "");

  return {
    provider,
    model,
    baseUrl,
    apiKey: savedKey || getScopedEnvApiKey(provider, baseUrl),
  };
}

/** Returns safe client-facing AI settings without exposing raw API keys. */
export async function getPublicAiSettings(): Promise<PublicAiSettings> {
  const raw = await readRawRows();
  const activeProvider = parseProvider(raw.aiProvider);
  const configs = parseProviderConfigs(raw.aiProviderConfigs);

  const providerConfigs = {} as Record<AiProvider, PublicProviderConfig>;
  for (const provider of AI_PROVIDERS) {
    const defaults = AI_PROVIDER_DEFAULTS[provider];
    const stored = configs[provider];
    const isActive = provider === activeProvider;

    const model =
      (isActive && typeof raw.aiModel === "string" && raw.aiModel.trim()) ||
      stored?.model?.trim() ||
      defaults.defaultModel;
    const baseUrl =
      (isActive && typeof raw.aiBaseUrl === "string" && raw.aiBaseUrl.trim()) ||
      stored?.baseUrl?.trim() ||
      defaults.defaultBaseUrl;
    const savedKey =
      (isActive && typeof raw.aiApiKey === "string" ? raw.aiApiKey.trim() : undefined) ??
      stored?.apiKey?.trim() ??
      "";
    const envKey = getScopedEnvApiKey(provider, baseUrl);

    providerConfigs[provider] = {
      model,
      baseUrl,
      hasApiKey: savedKey.length > 0,
      apiKeyPreview: maskApiKey(savedKey),
      envKeyAvailable: envKey.length > 0,
    };
  }

  const active = providerConfigs[activeProvider];
  return {
    provider: activeProvider,
    model: active.model,
    baseUrl: active.baseUrl,
    hasApiKey: active.hasApiKey,
    apiKeyPreview: active.apiKeyPreview,
    envKeyAvailable: active.envKeyAvailable,
    providerConfigs,
  };
}

/** Saves AI provider settings in the `settings` table. */
export async function updateAiSettings(patch: z.infer<typeof updateAiSettingsSchema>): Promise<PublicAiSettings> {
  const raw = await readRawRows();
  const prevProvider = parseProvider(raw.aiProvider);
  const configs = parseProviderConfigs(raw.aiProviderConfigs);

  // Preserve previous active provider config before potentially switching.
  if (typeof raw.aiModel === "string" || typeof raw.aiBaseUrl === "string" || typeof raw.aiApiKey === "string") {
    configs[prevProvider] = {
      model: typeof raw.aiModel === "string" ? raw.aiModel : configs[prevProvider]?.model,
      baseUrl: typeof raw.aiBaseUrl === "string" ? raw.aiBaseUrl : configs[prevProvider]?.baseUrl,
      apiKey: typeof raw.aiApiKey === "string" ? raw.aiApiKey : configs[prevProvider]?.apiKey,
    };
  }

  const nextProvider = patch.provider ?? prevProvider;
  const defaults = AI_PROVIDER_DEFAULTS[nextProvider];
  const existingForNext = configs[nextProvider] ?? {};

  const nextModel =
    patch.model !== undefined
      ? patch.model || defaults.defaultModel
      : existingForNext.model || defaults.defaultModel;

  const nextBaseUrl =
    patch.baseUrl !== undefined
      ? patch.baseUrl || defaults.defaultBaseUrl
      : existingForNext.baseUrl || defaults.defaultBaseUrl;

  const prevHostKey = extractHostKey(existingForNext.baseUrl || defaults.defaultBaseUrl);
  const nextHostKey = extractHostKey(nextBaseUrl);
  const hostChanged = patch.baseUrl !== undefined && prevHostKey !== nextHostKey;

  let nextApiKey = existingForNext.apiKey ?? "";
  if (patch.clearApiKey) {
    nextApiKey = "";
  } else if (patch.apiKey !== undefined && patch.apiKey.length > 0) {
    nextApiKey = patch.apiKey;
  } else if (hostChanged) {
    // Never forward a saved key to a different host when only Base URL changed.
    nextApiKey = "";
  }

  configs[nextProvider] = {
    model: nextModel,
    baseUrl: nextBaseUrl,
    apiKey: nextApiKey,
  };

  const rows = [
    { key: "aiProvider", value: JSON.stringify(nextProvider) },
    { key: "aiModel", value: JSON.stringify(nextModel) },
    { key: "aiBaseUrl", value: JSON.stringify(nextBaseUrl) },
    { key: "aiApiKey", value: JSON.stringify(nextApiKey) },
    { key: "aiProviderConfigs", value: JSON.stringify(configs) },
  ];

  const db = await getOwnerDb();
  await db
    .insert(settings)
    .values(rows.map((row) => ({ ...row, tenantId: OWNER_TENANT })))
    .onConflictDoUpdate({ target: [settings.tenantId, settings.key], set: { value: sql`excluded.value` } })
    .run();

  return getPublicAiSettings();
}
