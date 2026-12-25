"use client";

import { CheckCircle2, Eye, EyeOff, KeyRound, Loader2, Server, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  AI_PROVIDERS,
  AI_PROVIDER_DEFAULTS,
  type AiProvider,
  type PublicAiSettings,
} from "@/app/api/chat/_lib/types";
import { apiFetch } from "@/lib/client-api";

export const AI_SETTINGS_CHANGED_EVENT = "lifeos:ai-settings-changed";

const OPENAI_PRESETS = [
  { label: "Ollama (Local)", baseUrl: "http://localhost:11434/v1", model: "llama3.2" },
  { label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  { label: "LM Studio", baseUrl: "http://localhost:1234/v1", model: "local-model" },
  { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini" },
] as const;

const INPUT_CLASS =
  "min-h-11 w-full rounded-lg border border-line bg-bg px-3 py-2 text-base sm:text-sm text-fg placeholder:text-muted focus:border-accent aria-[invalid=true]:border-red-500";

export type AiSettingsTabProps = {
  /** Optional API endpoint override (defaults to `/api/chat/settings`, writing to the `settings` SQLite table). */
  endpoint?: string;
  /** Optional callback fired after settings are saved successfully. */
  onSaved?: (settings: PublicAiSettings) => void;
};

function isValidHttpUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function AiSettingsTab({ endpoint = "/api/chat/settings", onSaved }: AiSettingsTabProps) {
  const idPrefix = useId();
  const modelInputRef = useRef<HTMLInputElement>(null);
  const baseUrlInputRef = useRef<HTMLInputElement>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [serverState, setServerState] = useState<PublicAiSettings | null>(null);

  const [provider, setProvider] = useState<AiProvider>("anthropic");
  const [model, setModel] = useState(AI_PROVIDER_DEFAULTS.anthropic.defaultModel);
  const [baseUrl, setBaseUrl] = useState(AI_PROVIDER_DEFAULTS.anthropic.defaultBaseUrl);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [showApiKey, setShowApiKey] = useState(false);

  const [modelError, setModelError] = useState("");
  const [baseUrlError, setBaseUrlError] = useState("");
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiFetch<PublicAiSettings>(endpoint)
      .then((data) => {
        if (!active) return;
        setServerState(data);
        setProvider(data.provider);
        setModel(data.model);
        setBaseUrl(data.baseUrl);
        setErrorMessage("");
      })
      .catch((cause) => {
        if (!active) return;
        setErrorMessage(cause instanceof Error ? cause.message : "Could not load AI settings.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [endpoint]);

  const providerMeta = AI_PROVIDER_DEFAULTS[provider];
  const savedForProvider = serverState?.providerConfigs?.[provider];
  const hasSavedKey = savedForProvider?.hasApiKey ?? false;
  const savedKeyPreview = savedForProvider?.apiKeyPreview ?? "";
  const envKeyAvailable = savedForProvider?.envKeyAvailable ?? false;

  function selectProvider(next: AiProvider) {
    setProvider(next);
    const saved = serverState?.providerConfigs?.[next];
    const defaults = AI_PROVIDER_DEFAULTS[next];
    setModel(saved?.model || defaults.defaultModel);
    setBaseUrl(saved?.baseUrl || defaults.defaultBaseUrl);
    setApiKeyInput("");
    setShowApiKey(false);
    setModelError("");
    setBaseUrlError("");
    setStatusMessage("");
    setErrorMessage("");
  }

  function validateModel(value: string): string {
    return value.trim() ? "" : "Enter a model name (for example, claude-sonnet-4-20250514 or llama3.2).";
  }

  function validateBaseUrl(value: string): string {
    if (provider === "openai" && !value.trim()) {
      return "Enter a Base URL (for example, http://localhost:11434/v1).";
    }
    if (value.trim() && !isValidHttpUrl(value)) {
      return "Base URL must be a valid http:// or https:// address.";
    }
    return "";
  }

  async function persist(patch: {
    provider: AiProvider;
    model: string;
    baseUrl: string;
    apiKey?: string;
    clearApiKey?: boolean;
  }) {
    setSaving(true);
    setErrorMessage("");
    setStatusMessage("");
    try {
      const saved = await apiFetch<PublicAiSettings>(endpoint, {
        method: "PATCH",
        body: patch,
      });
      setServerState(saved);
      setProvider(saved.provider);
      setModel(saved.model);
      setBaseUrl(saved.baseUrl);
      setApiKeyInput("");
      setShowApiKey(false);
      setStatusMessage(`Saved ${AI_PROVIDER_DEFAULTS[saved.provider].label} (${saved.model}).`);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(AI_SETTINGS_CHANGED_EVENT, { detail: saved }));
      }
      onSaved?.(saved);
    } catch (cause) {
      setErrorMessage(cause instanceof Error ? cause.message : "Could not save AI settings.");
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextModelError = validateModel(model);
    const nextBaseUrlError = validateBaseUrl(baseUrl);
    setModelError(nextModelError);
    setBaseUrlError(nextBaseUrlError);

    if (nextModelError) {
      modelInputRef.current?.focus();
      return;
    }
    if (nextBaseUrlError) {
      baseUrlInputRef.current?.focus();
      return;
    }

    await persist({
      provider,
      model: model.trim(),
      baseUrl: baseUrl.trim(),
      ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
    });
  }

  async function handleClearApiKey() {
    await persist({
      provider,
      model: model.trim() || providerMeta.defaultModel,
      baseUrl: baseUrl.trim() || providerMeta.defaultBaseUrl,
      clearApiKey: true,
    });
  }

  const modelId = `${idPrefix}-model`;
  const modelHelpId = `${idPrefix}-model-help`;
  const modelErrId = `${idPrefix}-model-err`;
  const baseUrlId = `${idPrefix}-baseurl`;
  const baseUrlHelpId = `${idPrefix}-baseurl-help`;
  const baseUrlErrId = `${idPrefix}-baseurl-err`;
  const apiKeyId = `${idPrefix}-apikey`;
  const apiKeyHelpId = `${idPrefix}-apikey-help`;

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-6 text-sm text-muted">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        <span>Loading AI assistant settings…</span>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-5" aria-labelledby={`${idPrefix}-heading`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id={`${idPrefix}-heading`} className="flex items-center gap-2 text-base font-semibold">
            <Sparkles className="size-4 text-accent-fg" aria-hidden="true" />
            <span>AI Assistant Provider</span>
          </h2>
          <p className="mt-1 text-sm text-muted">
            <bdi>
              Credentials are stored locally in your LifeOS SQLite database and only sent to the provider you choose.
            </bdi>
          </p>
        </div>
        {serverState && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-bg px-2.5 py-1 text-xs text-muted">
            <CheckCircle2 className="size-3.5 text-emerald-500" aria-hidden="true" />
            <span>
              Active: {AI_PROVIDER_DEFAULTS[serverState.provider].shortLabel} · {serverState.model}
            </span>
          </span>
        )}
      </div>

      <fieldset className="space-y-2.5">
        <legend className="text-sm font-medium text-fg">Provider</legend>
        <div className="grid gap-2.5 sm:grid-cols-3">
          {AI_PROVIDERS.map((id) => {
            const meta = AI_PROVIDER_DEFAULTS[id];
            const selected = provider === id;
            const radioId = `${idPrefix}-provider-${id}`;
            const configured = serverState?.providerConfigs?.[id];
            return (
              <label
                key={id}
                htmlFor={radioId}
                className={`flex cursor-pointer flex-col gap-1 rounded-xl border p-3 transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent ${
                  selected
                    ? "border-accent bg-indigo-500/10 text-fg"
                    : "border-line bg-bg text-muted hover:border-accent/50 hover:text-fg"
                }`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-sm font-semibold text-fg">
                    <input
                      id={radioId}
                      type="radio"
                      name="aiProvider"
                      value={id}
                      checked={selected}
                      onChange={() => selectProvider(id)}
                      className="size-4 accent-accent"
                    />
                    {meta.shortLabel}
                  </span>
                  {(configured?.hasApiKey || configured?.envKeyAvailable || meta.apiKeyOptional) && (
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                      {configured?.hasApiKey
                        ? "Key set"
                        : configured?.envKeyAvailable
                          ? "Env key"
                          : "Local"}
                    </span>
                  )}
                </span>
                <span className="text-xs leading-relaxed text-muted">{meta.description}</span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {provider === "openai" && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted">Quick presets</p>
          <div className="flex flex-wrap gap-1.5">
            {OPENAI_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  setBaseUrl(preset.baseUrl);
                  setModel(preset.model);
                  setBaseUrlError("");
                  setModelError("");
                }}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 text-xs font-medium text-muted hover:border-accent hover:text-fg"
              >
                <Server className="size-3.5" aria-hidden="true" />
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-4">
        {/* Model */}
        <div className="space-y-1.5">
          <label htmlFor={modelId} className="block text-sm font-medium text-fg">
            Model name <span aria-hidden="true" className="text-red-500">*</span>
          </label>
          <p id={modelHelpId} className="text-xs text-muted">
            Pick a suggested model or type any model identifier supported by {providerMeta.label}.
          </p>
          <input
            ref={modelInputRef}
            id={modelId}
            name="aiModel"
            type="text"
            required
            value={model}
            onChange={(event) => {
              setModel(event.target.value);
              if (modelError) setModelError("");
            }}
            onBlur={() => setModelError(validateModel(model))}
            placeholder={providerMeta.defaultModel}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={modelError ? "true" : undefined}
            aria-describedby={modelError ? `${modelErrId} ${modelHelpId}` : modelHelpId}
            className={INPUT_CLASS}
          />
          {modelError && (
            <p id={modelErrId} role="alert" className="text-xs text-red-600 dark:text-red-400">
              {modelError}
            </p>
          )}
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {providerMeta.suggestedModels.map((candidate) => (
              <button
                key={candidate}
                type="button"
                onClick={() => {
                  setModel(candidate);
                  setModelError("");
                }}
                className={`rounded-md border px-2 py-1 text-xs transition-colors ${
                  model === candidate
                    ? "border-accent bg-indigo-500/15 text-accent-fg"
                    : "border-line bg-bg text-muted hover:border-accent/60 hover:text-fg"
                }`}
              >
                {candidate}
              </button>
            ))}
          </div>
        </div>

        {/* Base URL (always visible for OpenAI/Ollama, optional override for Anthropic/Google) */}
        <div className="space-y-1.5">
          <label htmlFor={baseUrlId} className="block text-sm font-medium text-fg">
            Base URL{" "}
            {provider === "openai" ? (
              <span aria-hidden="true" className="text-red-500">*</span>
            ) : (
              <span className="text-xs font-normal text-muted">(optional custom endpoint)</span>
            )}
          </label>
          <p id={baseUrlHelpId} className="text-xs text-muted">
            {provider === "openai"
              ? "For local Ollama, use http://localhost:11434/v1. For OpenAI, use https://api.openai.com/v1."
              : `Leave as default (${providerMeta.defaultBaseUrl}) unless routing through a custom proxy.`}
          </p>
          <input
            ref={baseUrlInputRef}
            id={baseUrlId}
            name="aiBaseUrl"
            type="url"
            required={provider === "openai"}
            value={baseUrl}
            onChange={(event) => {
              setBaseUrl(event.target.value);
              if (baseUrlError) setBaseUrlError("");
            }}
            onBlur={() => setBaseUrlError(validateBaseUrl(baseUrl))}
            placeholder={providerMeta.defaultBaseUrl}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            dir="ltr"
            aria-invalid={baseUrlError ? "true" : undefined}
            aria-describedby={baseUrlError ? `${baseUrlErrId} ${baseUrlHelpId}` : baseUrlHelpId}
            className={INPUT_CLASS}
          />
          {baseUrlError && (
            <p id={baseUrlErrId} role="alert" className="text-xs text-red-600 dark:text-red-400">
              {baseUrlError}
            </p>
          )}
        </div>

        {/* API Key */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={apiKeyId} className="text-sm font-medium text-fg">
              API key{" "}
              {providerMeta.apiKeyOptional && (
                <span className="text-xs font-normal text-muted">(optional for local Ollama)</span>
              )}
            </label>
            {hasSavedKey && (
              <span className="inline-flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
                <KeyRound className="size-3.5" aria-hidden="true" />
                <span>Saved ({savedKeyPreview})</span>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleClearApiKey}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted hover:bg-red-500/10 hover:text-red-500"
                >
                  <Trash2 className="size-3" aria-hidden="true" />
                  Clear
                </button>
              </span>
            )}
          </div>
          <p id={apiKeyHelpId} className="text-xs text-muted">
            {hasSavedKey
              ? "Leave blank to keep your currently saved key, or paste a new key to replace it."
              : envKeyAvailable
                ? "An environment variable key is detected on this machine. You can override it here."
                : providerMeta.apiKeyOptional
                  ? "Required for OpenAI/OpenRouter; leave empty for local Ollama or LM Studio."
                  : `Paste your ${providerMeta.label} API key.`}
          </p>
          <div className="relative flex items-center">
            <input
              id={apiKeyId}
              name="aiApiKey"
              type={showApiKey ? "text" : "password"}
              value={apiKeyInput}
              onChange={(event) => setApiKeyInput(event.target.value)}
              placeholder={hasSavedKey ? "Enter new API key to replace saved key" : providerMeta.apiKeyPlaceholder}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              dir="ltr"
              aria-describedby={apiKeyHelpId}
              className={`${INPUT_CLASS} pe-11`}
            />
            <button
              type="button"
              aria-pressed={showApiKey}
              aria-label={showApiKey ? "Hide API key" : "Show API key"}
              onClick={() => setShowApiKey((visible) => !visible)}
              className="absolute end-1.5 grid size-9 place-items-center rounded-md text-muted hover:bg-indigo-500/10 hover:text-fg"
            >
              {showApiKey ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
            </button>
          </div>
        </div>
      </div>

      {errorMessage && (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-600 dark:text-red-400">
          {errorMessage}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <div role="status" aria-live="polite" className="text-sm text-emerald-600 dark:text-emerald-400">
          {statusMessage}
        </div>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60"
        >
          {saving && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
          <span>{saving ? "Saving…" : "Save AI settings"}</span>
        </button>
      </div>
    </form>
  );
}

export default AiSettingsTab;
