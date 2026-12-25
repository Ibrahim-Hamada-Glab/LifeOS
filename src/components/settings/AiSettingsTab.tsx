"use client";

import { CheckCircle2, Eye, EyeOff, KeyRound, Loader2, Server, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  AI_PROVIDERS,
  AI_PROVIDER_DEFAULTS,
  isHttpUrl,
  type AiProvider,
  type PublicAiSettings,
} from "@/app/api/chat/_lib/types";
import { errorText } from "@/i18n/error-text";
import { APP_NAME } from "@/lib/brand";
import { apiFetch } from "@/lib/client-api";

export const AI_SETTINGS_CHANGED_EVENT = "lifeos:ai-settings-changed";

const OPENAI_PRESETS = [
  { id: "ollama", label: null, baseUrl: "http://localhost:11434/v1", model: "llama3.2" },
  { id: "openai", label: "OpenAI", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  { id: "lmstudio", label: "LM Studio", baseUrl: "http://localhost:1234/v1", model: "local-model" },
  { id: "openrouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini" },
] as const;

const INPUT_CLASS =
  "min-h-11 w-full rounded-lg border border-line bg-bg px-3 py-2 text-base sm:text-sm text-fg placeholder:text-muted focus:border-accent aria-[invalid=true]:border-red-500";

export type AiSettingsTabProps = {
  /** Optional API endpoint override (defaults to `/api/chat/settings`, writing to the `settings` SQLite table). */
  endpoint?: string;
  /** Optional callback fired after settings are saved successfully. */
  onSaved?: (settings: PublicAiSettings) => void;
};

export function AiSettingsTab({ endpoint = "/api/chat/settings", onSaved }: AiSettingsTabProps) {
  const { t } = useTranslation(["settings", "common"]);
  const tRef = useRef(t);
  tRef.current = t;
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
        setErrorMessage(errorText(tRef.current, cause, tRef.current("ai.loadFailed")));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [endpoint]);

  const providerMeta = AI_PROVIDER_DEFAULTS[provider];
  const providerLabel = t(`ai.providers.${provider}.label`);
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
    return value.trim() ? "" : t("ai.modelRequired");
  }

  function validateBaseUrl(value: string): string {
    if (provider === "openai" && !value.trim()) {
      return t("ai.baseUrlRequired");
    }
    if (value.trim() && !isHttpUrl(value)) {
      return t("ai.baseUrlInvalid");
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
      setStatusMessage(
        t("ai.savedStatus", { provider: t(`ai.providers.${saved.provider}.label`), model: saved.model }),
      );
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(AI_SETTINGS_CHANGED_EVENT, { detail: saved }));
      }
      onSaved?.(saved);
    } catch (cause) {
      setErrorMessage(errorText(t, cause, t("ai.saveFailed")));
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
        <span>{t("ai.loading")}</span>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-5" aria-labelledby={`${idPrefix}-heading`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id={`${idPrefix}-heading`} className="flex items-center gap-2 text-base font-semibold">
            <Sparkles className="size-4 text-accent-fg" aria-hidden="true" />
            <span>{t("ai.heading")}</span>
          </h2>
          <p className="mt-1 text-sm text-muted">
            <bdi>{t("ai.privacyHint", { app: APP_NAME })}</bdi>
          </p>
        </div>
        {serverState && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-bg px-2.5 py-1 text-xs text-muted">
            <CheckCircle2 className="size-3.5 text-emerald-500" aria-hidden="true" />
            <span>
              {t("ai.activeBadge", {
                provider: AI_PROVIDER_DEFAULTS[serverState.provider].shortLabel,
                model: serverState.model,
              })}
            </span>
          </span>
        )}
      </div>

      <fieldset className="space-y-2.5">
        <legend className="text-sm font-medium text-fg">{t("ai.providerLegend")}</legend>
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
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-medium text-emerald-800 dark:text-emerald-400">
                      {configured?.hasApiKey
                        ? t("ai.keySetBadge")
                        : configured?.envKeyAvailable
                          ? t("ai.envKeyBadge")
                          : t("ai.localBadge")}
                    </span>
                  )}
                </span>
                <span className="text-xs leading-relaxed text-muted">{t(`ai.providers.${id}.description`)}</span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {provider === "openai" && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted">{t("ai.quickPresets")}</p>
          <div className="flex flex-wrap gap-1.5">
            {OPENAI_PRESETS.map((preset) => (
              <button
                key={preset.id}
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
                {preset.label ?? t("ai.ollamaLocalPreset")}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-4">
        <div className="space-y-1.5">
          <label htmlFor={modelId} className="block text-sm font-medium text-fg">
            {t("ai.modelLabel")} <span aria-hidden="true" className="text-red-500">*</span>
          </label>
          <p id={modelHelpId} className="text-xs text-muted">
            {t("ai.modelHelp", { provider: providerLabel })}
          </p>
          <input
            ref={modelInputRef}
            id={modelId}
            name="aiModel"
            type="text"
            dir="ltr"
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
            <p id={modelErrId} role="alert" className="text-xs text-red-700 dark:text-red-400">
              {modelError}
            </p>
          )}
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {providerMeta.suggestedModels.map((candidate) => (
              <button
                key={candidate}
                type="button"
                dir="ltr"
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

        <div className="space-y-1.5">
          <label htmlFor={baseUrlId} className="block text-sm font-medium text-fg">
            {t("ai.baseUrlLabel")}{" "}
            {provider === "openai" ? (
              <span aria-hidden="true" className="text-red-500">*</span>
            ) : (
              <span className="text-xs font-normal text-muted">{t("ai.optionalCustomEndpoint")}</span>
            )}
          </label>
          <p id={baseUrlHelpId} className="text-xs text-muted">
            {provider === "openai"
              ? t("ai.baseUrlOpenAiHelp")
              : t("ai.baseUrlDefaultHelp", { url: providerMeta.defaultBaseUrl })}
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
            <p id={baseUrlErrId} role="alert" className="text-xs text-red-700 dark:text-red-400">
              {baseUrlError}
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={apiKeyId} className="text-sm font-medium text-fg">
              {t("ai.apiKeyLabel")}{" "}
              {providerMeta.apiKeyOptional && (
                <span className="text-xs font-normal text-muted">{t("ai.optionalForLocalOllama")}</span>
              )}
            </label>
            {hasSavedKey && (
              <span className="inline-flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
                <KeyRound className="size-3.5" aria-hidden="true" />
                <span>{t("ai.savedKeyPreview", { preview: savedKeyPreview })}</span>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleClearApiKey}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted hover:bg-red-500/10 hover:text-red-500"
                >
                  <Trash2 className="size-3" aria-hidden="true" />
                  {t("common:actions.clear")}
                </button>
              </span>
            )}
          </div>
          <p id={apiKeyHelpId} className="text-xs text-muted">
            {hasSavedKey
              ? t("ai.apiKeyHelpSaved")
              : envKeyAvailable
                ? t("ai.apiKeyHelpEnv")
                : providerMeta.apiKeyOptional
                  ? t("ai.apiKeyHelpOpenAi")
                  : t("ai.apiKeyHelpDefault", { provider: providerLabel })}
          </p>
          <div className="relative flex items-center">
            <input
              id={apiKeyId}
              name="aiApiKey"
              type={showApiKey ? "text" : "password"}
              value={apiKeyInput}
              onChange={(event) => setApiKeyInput(event.target.value)}
              placeholder={
                hasSavedKey
                  ? t("ai.replaceKeyPlaceholder")
                  : provider === "openai"
                    ? t("ai.providers.openai.apiKeyPlaceholder")
                    : providerMeta.apiKeyPlaceholder
              }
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
              aria-label={showApiKey ? t("ai.hideApiKey") : t("ai.showApiKey")}
              onClick={() => setShowApiKey((visible) => !visible)}
              className="absolute end-1.5 grid size-9 place-items-center rounded-md text-muted hover:bg-indigo-500/10 hover:text-fg"
            >
              {showApiKey ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
            </button>
          </div>
        </div>
      </div>

      {errorMessage && (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-400">
          {errorMessage}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <div role="status" aria-live="polite" className="text-sm text-emerald-700 dark:text-emerald-400">
          {statusMessage}
        </div>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60"
        >
          {saving && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
          <span>{saving ? t("common:actions.saving") : t("ai.saveButton")}</span>
        </button>
      </div>
    </form>
  );
}

export default AiSettingsTab;
