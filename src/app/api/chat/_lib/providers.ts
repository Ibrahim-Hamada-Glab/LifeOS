import { iterateSseFrames } from "./sse";
import type { ChatToolDefinition, JsonSchema } from "./tools";
import type { AiSettingsRecord } from "./types";

const ANTHROPIC_MAX_TOKENS = 4096;
const MAX_ERROR_SNIPPET_CHARS = 240;

export type ProviderToolCall = {
  id: string;
  name: string;
  args: Record<string, unknown>;
  parseError?: string;
};

export type ProviderTurnMessage =
  | { role: "user"; text: string }
  | { role: "assistant"; text: string; toolCalls?: ProviderToolCall[]; rawGeminiParts?: unknown[] }
  | {
      role: "tool_results";
      results: { callId: string; name: string; content: string; isError: boolean }[];
    };

export type ProviderStreamResult = {
  text: string;
  toolCalls: ProviderToolCall[];
  rawGeminiParts?: unknown[];
  truncatedByMaxTokens?: boolean;
};

export type StreamProviderOptions = {
  config: AiSettingsRecord;
  systemPrompt: string;
  messages: ProviderTurnMessage[];
  tools: readonly ChatToolDefinition[];
  /** Keeps tool definitions in the payload (for history validity) while forbidding new tool calls. */
  disableToolUse?: boolean;
  onTextDelta: (delta: string) => void;
  signal?: AbortSignal;
};

function stripTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

/** Parses serialized tool JSON arguments without swallowing truncation or syntax errors. */
export function parseToolArgs(
  raw: string,
  truncatedByLimit = false,
): { args: Record<string, unknown>; parseError?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    if (truncatedByLimit) {
      return { args: {}, parseError: "Tool arguments were truncated because the model reached its output token limit." };
    }
    return { args: {} };
  }

  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { args: parsed as Record<string, unknown> };
    }
    return { args: {}, parseError: "Tool arguments must be a JSON object." };
  } catch {
    return {
      args: {},
      parseError: truncatedByLimit
        ? "Tool arguments were truncated because the model reached its output token limit."
        : "Tool arguments were not valid JSON.",
    };
  }
}

async function readErrorText(response: Response, providerLabel: string): Promise<string> {
  const raw = await response.text().catch(() => "");
  try {
    const parsed = JSON.parse(raw) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof parsed.error === "string" && parsed.error) return `${providerLabel}: ${parsed.error}`;
    if (parsed.error && typeof parsed.error === "object" && parsed.error.message) {
      return `${providerLabel}: ${parsed.error.message}`;
    }
    if (typeof parsed.message === "string" && parsed.message) return `${providerLabel}: ${parsed.message}`;
  } catch {
    // Plain text error body
  }
  const snippet = raw.trim().slice(0, MAX_ERROR_SNIPPET_CHARS);
  return snippet ? `${providerLabel} (${response.status}): ${snippet}` : `${providerLabel} request failed (${response.status})`;
}

/** Converts our JSON schema into standard OpenAI / Anthropic JSON Schema (using type arrays for nullable). */
export function toStandardJsonSchema(schema: JsonSchema): Record<string, unknown> {
  const out: Record<string, unknown> = {
    type: schema.nullable ? [schema.type, "null"] : schema.type,
  };
  if (schema.description) out.description = schema.description;
  if (schema.enum) out.enum = [...schema.enum];
  if (schema.items) out.items = toStandardJsonSchema(schema.items);
  if (schema.properties) {
    out.properties = Object.fromEntries(
      Object.entries(schema.properties).map(([k, v]) => [k, toStandardJsonSchema(v)]),
    );
  }
  if (schema.required && schema.required.length > 0) out.required = schema.required;
  return out;
}

/** Converts our JSON schema into Gemini's OpenAPI 3.0 subset (uses nullable: true, never type arrays). */
export function toGeminiSchema(schema: JsonSchema): Record<string, unknown> {
  const out: Record<string, unknown> = {
    type: schema.type.toUpperCase(),
  };
  if (schema.nullable) out.nullable = true;
  if (schema.description) out.description = schema.description;
  if (schema.enum) out.enum = [...schema.enum];
  if (schema.items) out.items = toGeminiSchema(schema.items);
  if (schema.properties && Object.keys(schema.properties).length > 0) {
    out.properties = Object.fromEntries(
      Object.entries(schema.properties).map(([k, v]) => [k, toGeminiSchema(v)]),
    );
  }
  if (schema.required && schema.required.length > 0) out.required = schema.required;
  return out;
}

/** Builds a Gemini functionDeclaration, omitting `parameters` for parameterless tools so Gemini accepts it. */
export function toGeminiFunctionDeclaration(tool: ChatToolDefinition): Record<string, unknown> {
  const declaration: Record<string, unknown> = {
    name: tool.name,
    description: tool.description,
  };
  const hasProperties =
    tool.parameters.properties !== undefined && Object.keys(tool.parameters.properties).length > 0;
  if (hasProperties) {
    declaration.parameters = toGeminiSchema(tool.parameters);
  }
  return declaration;
}

// ── 1. Anthropic (Claude) ─────────────────────────────────────────────────

async function streamAnthropic(options: StreamProviderOptions): Promise<ProviderStreamResult> {
  const { config, systemPrompt, messages, tools, onTextDelta, signal } = options;
  if (!config.apiKey) {
    throw new Error("Anthropic API key is missing. Add your API key in AI Settings.");
  }

  const base = stripTrailingSlash(config.baseUrl || "https://api.anthropic.com");
  const endpoint = base.endsWith("/v1/messages")
    ? base
    : base.endsWith("/v1")
      ? `${base}/messages`
      : `${base}/v1/messages`;

  const anthropicMessages: Array<{ role: string; content: unknown }> = [];
  for (const msg of messages) {
    if (msg.role === "user") {
      if (msg.text) anthropicMessages.push({ role: "user", content: msg.text });
      continue;
    }
    if (msg.role === "tool_results") {
      anthropicMessages.push({
        role: "user",
        content: msg.results.map((r) => ({
          type: "tool_result",
          tool_use_id: r.callId,
          content: r.content,
          is_error: r.isError || undefined,
        })),
      });
      continue;
    }

    const blocks: Record<string, unknown>[] = [];
    if (msg.text) blocks.push({ type: "text", text: msg.text });
    for (const tc of msg.toolCalls ?? []) {
      blocks.push({ type: "tool_use", id: tc.id, name: tc.name, input: tc.args });
    }
    // Never send empty text blocks to Anthropic (it rejects them with HTTP 400).
    if (blocks.length > 0) {
      anthropicMessages.push({ role: "assistant", content: blocks });
    }
  }

  const body: Record<string, unknown> = {
    model: config.model,
    max_tokens: ANTHROPIC_MAX_TOKENS,
    stream: true,
    system: systemPrompt,
    messages: anthropicMessages,
  };
  if (tools.length > 0) {
    body.tools = tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: toStandardJsonSchema(tool.parameters),
    }));
    if (options.disableToolUse) {
      body.tool_choice = { type: "none" };
    }
  }

  const response = await fetch(endpoint, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      "x-api-key": config.apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify(body),
  });

  if (!response.ok || !response.body) {
    throw new Error(await readErrorText(response, "Anthropic"));
  }

  let text = "";
  let truncatedByMaxTokens = false;
  const pendingTools = new Map<number, { id: string; name: string; rawArgs: string }>();
  const completedRawTools: Array<{ id: string; name: string; rawArgs: string }> = [];

  for await (const frame of iterateSseFrames(response.body)) {
    if (!frame.data || frame.data === "[DONE]") continue;
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(frame.data) as Record<string, unknown>;
    } catch {
      continue;
    }

    const type = payload.type;
    if (type === "error") {
      const err = payload.error as { message?: string } | undefined;
      throw new Error(`Anthropic: ${err?.message ?? "Stream error"}`);
    }
    if (type === "message_delta") {
      const delta = payload.delta as { stop_reason?: string } | undefined;
      if (delta?.stop_reason === "max_tokens") {
        truncatedByMaxTokens = true;
      }
    } else if (type === "content_block_start") {
      const index = Number(payload.index);
      const block = payload.content_block as { type?: string; id?: string; name?: string } | undefined;
      if (block?.type === "tool_use" && block.name) {
        pendingTools.set(index, {
          id: block.id || crypto.randomUUID(),
          name: block.name,
          rawArgs: "",
        });
      }
    } else if (type === "content_block_delta") {
      const index = Number(payload.index);
      const delta = payload.delta as { type?: string; text?: string; partial_json?: string } | undefined;
      if (delta?.type === "text_delta" && typeof delta.text === "string") {
        text += delta.text;
        onTextDelta(delta.text);
      } else if (delta?.type === "input_json_delta" && typeof delta.partial_json === "string") {
        const entry = pendingTools.get(index);
        if (entry) entry.rawArgs += delta.partial_json;
      }
    } else if (type === "content_block_stop") {
      const index = Number(payload.index);
      const entry = pendingTools.get(index);
      if (entry) {
        completedRawTools.push(entry);
        pendingTools.delete(index);
      }
    }
  }

  for (const entry of pendingTools.values()) {
    completedRawTools.push(entry);
  }

  const toolCalls: ProviderToolCall[] = completedRawTools.map((entry) => {
    const { args, parseError } = parseToolArgs(entry.rawArgs, truncatedByMaxTokens);
    return { id: entry.id, name: entry.name, args, parseError };
  });

  return { text, toolCalls, truncatedByMaxTokens };
}

// ── 2. Google (Gemini) ────────────────────────────────────────────────────

async function streamGemini(options: StreamProviderOptions): Promise<ProviderStreamResult> {
  const { config, systemPrompt, messages, tools, onTextDelta, signal } = options;
  if (!config.apiKey) {
    throw new Error("Google Gemini API key is missing. Add your API key in AI Settings.");
  }

  const base = stripTrailingSlash(config.baseUrl || "https://generativelanguage.googleapis.com");
  const modelName = config.model.replace(/^models\//, "");
  const endpoint = `${base}/v1beta/models/${encodeURIComponent(modelName)}:streamGenerateContent?alt=sse`;

  const contents: Array<{ role: string; parts: unknown[] }> = [];
  for (const msg of messages) {
    if (msg.role === "user") {
      if (msg.text) contents.push({ role: "user", parts: [{ text: msg.text }] });
      continue;
    }
    if (msg.role === "tool_results") {
      contents.push({
        role: "user",
        parts: msg.results.map((r) => {
          let responseObj: Record<string, unknown>;
          try {
            const parsed = JSON.parse(r.content);
            responseObj =
              parsed && typeof parsed === "object" && !Array.isArray(parsed)
                ? (parsed as Record<string, unknown>)
                : { result: parsed };
          } catch {
            responseObj = { result: r.content };
          }
          return {
            functionResponse: {
              name: r.name,
              response: responseObj,
            },
          };
        }),
      });
      continue;
    }

    if (msg.rawGeminiParts && msg.rawGeminiParts.length > 0) {
      contents.push({ role: "model", parts: msg.rawGeminiParts });
      continue;
    }

    const parts: Record<string, unknown>[] = [];
    if (msg.text) parts.push({ text: msg.text });
    for (const tc of msg.toolCalls ?? []) {
      parts.push({ functionCall: { name: tc.name, args: tc.args } });
    }
    if (parts.length > 0) {
      contents.push({ role: "model", parts });
    }
  }

  const body: Record<string, unknown> = {
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents,
  };
  if (tools.length > 0) {
    body.tools = [{ functionDeclarations: tools.map(toGeminiFunctionDeclaration) }];
    if (options.disableToolUse) {
      body.toolConfig = { functionCallingConfig: { mode: "NONE" } };
    }
  }

  const response = await fetch(endpoint, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": config.apiKey,
    },
    body: JSON.stringify(body),
  });

  if (!response.ok || !response.body) {
    throw new Error(await readErrorText(response, "Gemini"));
  }

  let text = "";
  let truncatedByMaxTokens = false;
  const toolCalls: ProviderToolCall[] = [];
  const rawGeminiParts: unknown[] = [];

  for await (const frame of iterateSseFrames(response.body)) {
    if (!frame.data || frame.data === "[DONE]") continue;
    let payload: {
      candidates?: Array<{
        finishReason?: string;
        content?: {
          parts?: Array<{
            text?: string;
            thought?: boolean;
            thoughtSignature?: string;
            functionCall?: { id?: string; name: string; args?: Record<string, unknown> };
          }>;
        };
      }>;
      error?: { message?: string };
    };
    try {
      payload = JSON.parse(frame.data);
    } catch {
      continue;
    }

    if (payload.error?.message) {
      throw new Error(`Gemini: ${payload.error.message}`);
    }

    const candidate = payload.candidates?.[0];
    if (candidate?.finishReason === "MAX_TOKENS") {
      truncatedByMaxTokens = true;
    }

    const parts = candidate?.content?.parts ?? [];
    for (const part of parts) {
      rawGeminiParts.push(part);
      if (typeof part.text === "string" && part.text && !part.thought) {
        text += part.text;
        onTextDelta(part.text);
      }
      if (part.functionCall?.name) {
        toolCalls.push({
          id: part.functionCall.id || crypto.randomUUID(),
          name: part.functionCall.name,
          args:
            part.functionCall.args && typeof part.functionCall.args === "object"
              ? part.functionCall.args
              : {},
        });
      }
    }
  }

  return { text, toolCalls, rawGeminiParts, truncatedByMaxTokens };
}

// ── 3. OpenAI-Compatible / Local Ollama ───────────────────────────────────

function resolveOpenAiEndpoint(baseUrl: string): string {
  const clean = stripTrailingSlash(baseUrl || "http://localhost:11434/v1");
  if (clean.endsWith("/chat/completions")) return clean;
  if (/^https?:\/\/(localhost|127\.0\.0\.1):11434$/i.test(clean)) {
    return `${clean}/v1/chat/completions`;
  }
  return `${clean}/chat/completions`;
}

function isCompleteJsonObject(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

async function streamOpenAiCompatible(options: StreamProviderOptions): Promise<ProviderStreamResult> {
  const { config, systemPrompt, messages, tools, onTextDelta, signal } = options;
  const endpoint = resolveOpenAiEndpoint(config.baseUrl);

  const openAiMessages: Record<string, unknown>[] = [{ role: "system", content: systemPrompt }];
  for (const msg of messages) {
    if (msg.role === "user") {
      if (msg.text) openAiMessages.push({ role: "user", content: msg.text });
    } else if (msg.role === "assistant") {
      const hasTools = Boolean(msg.toolCalls && msg.toolCalls.length > 0);
      if (!msg.text && !hasTools) continue;
      const entry: Record<string, unknown> = {
        role: "assistant",
        content: msg.text || (hasTools ? null : ""),
      };
      if (hasTools && msg.toolCalls) {
        entry.tool_calls = msg.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.args),
          },
        }));
      }
      openAiMessages.push(entry);
    } else if (msg.role === "tool_results") {
      for (const r of msg.results) {
        openAiMessages.push({
          role: "tool",
          tool_call_id: r.callId,
          content: r.content,
        });
      }
    }
  }

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;

  const body: Record<string, unknown> = {
    model: config.model,
    stream: true,
    messages: openAiMessages,
  };
  if (tools.length > 0) {
    body.tools = tools.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: toStandardJsonSchema(tool.parameters),
      },
    }));
    if (options.disableToolUse) {
      body.tool_choice = "none";
    }
  }

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      signal,
      headers,
      body: JSON.stringify(body),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not connect to ${endpoint} (${detail}). Check your Base URL or make sure Ollama is running.`);
  }

  if (!response.ok || !response.body) {
    throw new Error(await readErrorText(response, "OpenAI / Ollama"));
  }

  const contentType = response.headers.get("content-type") ?? "";
  // Graceful fallback if an OpenAI-compatible server returned non-streaming JSON
  if (contentType.includes("application/json")) {
    const json = (await response.json()) as {
      choices?: Array<{
        finish_reason?: string | null;
        message?: {
          content?: string | null;
          tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>;
        };
      }>;
    };
    const choice = json.choices?.[0];
    const truncatedByMaxTokens = choice?.finish_reason === "length";
    const msg = choice?.message;
    const text = msg?.content ?? "";
    if (text) onTextDelta(text);
    const toolCalls: ProviderToolCall[] = (msg?.tool_calls ?? [])
      .filter((tc) => tc.function?.name)
      .map((tc) => {
        const { args, parseError } = parseToolArgs(tc.function!.arguments ?? "", truncatedByMaxTokens);
        return {
          id: tc.id || crypto.randomUUID(),
          name: tc.function!.name!,
          args,
          parseError,
        };
      });
    return { text, toolCalls, truncatedByMaxTokens };
  }

  let text = "";
  let truncatedByMaxTokens = false;
  const toolAccumulator = new Map<number, { id: string; name: string; rawArgs: string }>();
  const indexById = new Map<string, number>();
  const rawIndexToSlot = new Map<number, number>();
  let nextImplicitSlot = 0;

  for await (const frame of iterateSseFrames(response.body)) {
    if (!frame.data || frame.data === "[DONE]") continue;
    let payload: {
      error?: { message?: string };
      choices?: Array<{
        finish_reason?: string | null;
        delta?: {
          content?: string | null;
          tool_calls?: Array<{
            index?: number;
            id?: string;
            function?: { name?: string; arguments?: string };
          }>;
        };
      }>;
    };
    try {
      payload = JSON.parse(frame.data);
    } catch {
      continue;
    }

    if (payload.error?.message) {
      throw new Error(`OpenAI / Ollama: ${payload.error.message}`);
    }

    const choice = payload.choices?.[0];
    if (choice?.finish_reason === "length") {
      truncatedByMaxTokens = true;
    }

    const delta = choice?.delta;
    if (!delta) continue;

    if (typeof delta.content === "string" && delta.content) {
      text += delta.content;
      onTextDelta(delta.content);
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls) {
        let idx: number;
        if (tc.id && indexById.has(tc.id)) {
          idx = indexById.get(tc.id)!;
        } else if (tc.id) {
          if (typeof tc.index === "number") {
            const mappedSlot = rawIndexToSlot.get(tc.index) ?? tc.index;
            if (!toolAccumulator.has(mappedSlot)) {
              idx = mappedSlot;
              if (idx >= nextImplicitSlot) nextImplicitSlot = idx + 1;
            } else if (tc.function?.name) {
              // New tool call sharing a repeated index: allocate a new slot.
              idx = nextImplicitSlot++;
            } else {
              // Arguments-only continuation from a server emitting a fresh id per chunk.
              idx = mappedSlot;
            }
            rawIndexToSlot.set(tc.index, idx);
          } else {
            idx = nextImplicitSlot++;
          }
          indexById.set(tc.id, idx);
        } else if (typeof tc.index === "number") {
          idx = rawIndexToSlot.get(tc.index) ?? tc.index;
          if (idx >= nextImplicitSlot) nextImplicitSlot = idx + 1;
          rawIndexToSlot.set(tc.index, idx);
        } else {
          // Server omitted both index and id: start a new slot if a fresh name arrives after a complete call.
          const lastSlot = nextImplicitSlot - 1;
          const lastEntry = lastSlot >= 0 ? toolAccumulator.get(lastSlot) : undefined;
          const shouldStartNew =
            !lastEntry ||
            Boolean(tc.function?.name && lastEntry.name && (!lastEntry.rawArgs || isCompleteJsonObject(lastEntry.rawArgs)));
          idx = shouldStartNew ? nextImplicitSlot++ : lastSlot;
        }

        const current = toolAccumulator.get(idx) ?? {
          id: tc.id || crypto.randomUUID(),
          name: "",
          rawArgs: "",
        };
        if (tc.id) {
          current.id = tc.id;
          indexById.set(tc.id, idx);
        }
        if (tc.function?.name) current.name += tc.function.name;
        if (tc.function?.arguments) current.rawArgs += tc.function.arguments;
        toolAccumulator.set(idx, current);
      }
    }
  }

  const toolCalls: ProviderToolCall[] = [...toolAccumulator.entries()]
    .sort(([a], [b]) => a - b)
    .filter(([, entry]) => entry.name)
    .map(([, entry]) => {
      const { args, parseError } = parseToolArgs(entry.rawArgs, truncatedByMaxTokens);
      return { id: entry.id, name: entry.name, args, parseError };
    });

  return { text, toolCalls, truncatedByMaxTokens };
}

export async function streamProviderTurn(options: StreamProviderOptions): Promise<ProviderStreamResult> {
  switch (options.config.provider) {
    case "anthropic":
      return streamAnthropic(options);
    case "google":
      return streamGemini(options);
    case "openai":
      return streamOpenAiCompatible(options);
  }
}
