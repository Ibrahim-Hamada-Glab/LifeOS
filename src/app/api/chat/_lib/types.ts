export const AI_PROVIDERS = ["anthropic", "google", "openai"] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];
export const MAX_SESSION_TITLE = 80;
export const DEFAULT_SESSION_LIST_LIMIT = 200;

/** True when empty or a valid http:// / https:// URL. */
export function isHttpUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export type AiProviderDefaults = {
  id: AiProvider;
  label: string;
  shortLabel: string;
  description: string;
  defaultModel: string;
  suggestedModels: readonly string[];
  defaultBaseUrl: string;
  apiKeyPlaceholder: string;
  apiKeyOptional?: boolean;
};

export const AI_PROVIDER_DEFAULTS: Record<AiProvider, AiProviderDefaults> = {
  anthropic: {
    id: "anthropic",
    label: "Anthropic (Claude)",
    shortLabel: "Claude",
    description: "Claude models via the Anthropic Messages API.",
    defaultModel: "claude-sonnet-4-20250514",
    suggestedModels: ["claude-sonnet-4-20250514", "claude-3-7-sonnet-latest", "claude-3-5-haiku-latest"],
    defaultBaseUrl: "https://api.anthropic.com",
    apiKeyPlaceholder: "sk-ant-...",
  },
  google: {
    id: "google",
    label: "Google (Gemini)",
    shortLabel: "Gemini",
    description: "Gemini models via Google AI Studio / Generative Language API.",
    defaultModel: "gemini-3.5-flash-lite",
    suggestedModels: [
      "gemini-3.5-flash-lite",
      "gemini-3.8-flash",
      "gemini-4-neon",
      "gemini-4-carbon",
      "gemini-helium",
      "gemini-3.1-pro-preview",
    ],
    defaultBaseUrl: "https://generativelanguage.googleapis.com",
    apiKeyPlaceholder: "AIza...",
  },
  openai: {
    id: "openai",
    label: "OpenAI-compatible / Local Ollama",
    shortLabel: "OpenAI / Ollama",
    description: "OpenAI, Ollama, LM Studio, OpenRouter, or any /v1/chat/completions endpoint.",
    defaultModel: "llama3.2",
    suggestedModels: ["llama3.2", "qwen2.5", "gpt-4o-mini", "gpt-4.1-mini"],
    defaultBaseUrl: "http://localhost:11434/v1",
    apiKeyPlaceholder: "sk-... (optional for local Ollama)",
    apiKeyOptional: true,
  },
};

export type AiSettingsRecord = {
  provider: AiProvider;
  model: string;
  apiKey: string;
  baseUrl: string;
};

export type PublicProviderConfig = {
  model: string;
  baseUrl: string;
  hasApiKey: boolean;
  apiKeyPreview: string;
  envKeyAvailable: boolean;
};

export type PublicAiSettings = {
  provider: AiProvider;
  model: string;
  baseUrl: string;
  hasApiKey: boolean;
  apiKeyPreview: string;
  envKeyAvailable: boolean;
  providerConfigs: Record<AiProvider, PublicProviderConfig>;
};

export type ChatContext = {
  noteId?: string | null;
  projectId?: string | null;
  noteTitle?: string | null;
  projectTitle?: string | null;
  pathname?: string | null;
};

export type StoredToolCall = {
  id: string;
  name: string;
  args: Record<string, unknown>;
  ok: boolean;
  summary: string;
  kind: "read" | "write";
  result?: unknown;
  error?: string;
};

export type ChatSessionDTO = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
};

/** "interrupted" is a reply whose server went away before it finished. */
export type ChatMessageStatus = "streaming" | "stopping" | "complete" | "stopped" | "failed" | "interrupted";

/** Whether the server is still working on the message. */
export function isRunningStatus(status: ChatMessageStatus): boolean {
  return status === "streaming" || status === "stopping";
}

export type ChatMessageDTO = {
  id: string;
  sessionId: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  toolCalls: StoredToolCall[] | null;
  status: ChatMessageStatus;
  error: string | null;
  createdAt: string;
};

export type ChatStreamEvent =
  | { type: "session"; sessionId: string; title: string; created: boolean }
  | { type: "text"; delta: string }
  | { type: "tool_start"; id: string; name: string; args: Record<string, unknown>; label: string; kind: "read" | "write" }
  | { type: "tool_result"; toolCall: StoredToolCall }
  | { type: "done"; sessionId: string; messageId: string | null; title: string; mutated: boolean; stopped: boolean }
  | { type: "error"; message: string; mutated?: boolean };
