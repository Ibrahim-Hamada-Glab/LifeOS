import { z } from "zod";
import { NotFoundError } from "@/services/errors";
import { idSchema } from "@/services/validation";
import { buildSystemPrompt } from "./_lib/prompt";
import { streamProviderTurn, type ProviderTurnMessage } from "./_lib/providers";
import {
  appendChatMessage,
  createChatSession,
  deriveSessionTitle,
  getChatSession,
  listRecentChatMessages,
  renameChatSession,
} from "./_lib/sessions";
import { getAiSettings, validateProviderReady } from "./_lib/settings";
import { CHAT_TOOLS, getChatTool, runChatTool } from "./_lib/tools";
import type { ChatMessageDTO, ChatStreamEvent, StoredToolCall } from "./_lib/types";

export const dynamic = "force-dynamic";

const MAX_HISTORY_MESSAGES = 30;
const MAX_TOOL_ROUNDS = 8;
const MAX_TOOL_OUTPUT_CHARS = 16_000;
const MAX_USER_MESSAGE_CHARS = 16_000;
const MAX_PATHNAME_CHARS = 300;
const TOOL_LIMIT_NOTICE = `*(Reached the ${MAX_TOOL_ROUNDS}-step tool limit for this turn. Send a follow-up message to continue.)*`;
const TOOL_LIMIT_WRAPUP_FAILED_NOTICE = `*(Reached the ${MAX_TOOL_ROUNDS}-step tool limit and could not generate a final summary. Send a follow-up message to continue.)*`;
const MAX_TOKENS_NOTICE = "*(Response was truncated because the model reached its output token limit. Ask me to continue if needed.)*";

const chatRequestSchema = z.strictObject({
  sessionId: idSchema.nullable().optional(),
  message: z.string().trim().min(1, "Enter a message").max(MAX_USER_MESSAGE_CHARS),
  context: z
    .object({
      noteId: idSchema.nullable().optional(),
      projectId: idSchema.nullable().optional(),
      pathname: z.string().max(MAX_PATHNAME_CHARS).nullable().optional(),
    })
    .optional(),
});

function formatSse(event: ChatStreamEvent): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`);
}

function sqliteErrorCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined;
  if ("code" in error && typeof error.code === "string") return error.code;
  return sqliteErrorCode(error.cause);
}

function serializeToolOutput(executed: StoredToolCall): string {
  const raw = JSON.stringify(
    executed.ok
      ? { ok: true, summary: executed.summary, result: executed.result }
      : { ok: false, error: executed.error ?? executed.summary },
  );
  if (raw.length <= MAX_TOOL_OUTPUT_CHARS) return raw;
  return `${raw.slice(0, MAX_TOOL_OUTPUT_CHARS)}… [truncated]`;
}

function historyToProviderMessages(history: ChatMessageDTO[]): ProviderTurnMessage[] {
  const turns: ProviderTurnMessage[] = [];
  for (const msg of history) {
    if (msg.role === "user") {
      const trimmed = msg.content.trim();
      if (trimmed) turns.push({ role: "user", text: trimmed });
    } else if (msg.role === "assistant") {
      const toolSummary =
        msg.toolCalls && msg.toolCalls.length > 0
          ? `\n\n[Workspace actions performed: ${msg.toolCalls.map((t) => t.summary).join("; ")}]`
          : "";
      const combined = `${msg.content}${toolSummary}`.trim();
      // Skip empty assistant rows so providers like Anthropic never reject empty text blocks.
      if (combined) turns.push({ role: "assistant", text: combined });
    }
  }
  // Ensure the history window begins on a user turn (some providers reject leading assistant turns).
  while (turns.length > 0 && turns[0].role !== "user") {
    turns.shift();
  }
  return turns;
}

/** Saves an assistant turn only if non-empty; never throws so error events can always be sent. */
function trySaveAssistantTurn(
  sessionId: string,
  content: string,
  toolCalls: StoredToolCall[],
): { message: ChatMessageDTO | null; sessionDeleted: boolean; saveError: string | null } {
  const trimmed = content.trim();
  if (!trimmed && toolCalls.length === 0) {
    return { message: null, sessionDeleted: false, saveError: null };
  }
  try {
    const message = appendChatMessage({
      sessionId,
      role: "assistant",
      content: trimmed,
      toolCalls,
    });
    return { message, sessionDeleted: false, saveError: null };
  } catch (error) {
    if (sqliteErrorCode(error) === "SQLITE_CONSTRAINT_FOREIGNKEY") {
      return { message: null, sessionDeleted: true, saveError: null };
    }
    const detail = error instanceof Error ? error.message : "Database write failed";
    return { message: null, sessionDeleted: false, saveError: `Could not save assistant reply (${detail}).` };
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "Send the body as application/json" }, { status: 415 });
  }

  let parsedBody: z.infer<typeof chatRequestSchema>;
  try {
    const raw = await request.json();
    parsedBody = chatRequestSchema.parse(raw);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return Response.json({ error: z.prettifyError(error) }, { status: 400 });
    }
    return Response.json({ error: "The body is not valid JSON" }, { status: 400 });
  }

  // Validate active provider readiness BEFORE creating a session or saving a user message.
  const config = getAiSettings();
  const configError = validateProviderReady(config);
  if (configError) {
    return Response.json({ error: configError }, { status: 400 });
  }

  let session;
  let created = false;
  let priorMessages: ChatMessageDTO[] = [];

  try {
    if (parsedBody.sessionId) {
      session = getChatSession(parsedBody.sessionId);
      priorMessages = listRecentChatMessages(session.id, MAX_HISTORY_MESSAGES);
      if (priorMessages.length === 0 && session.title === "New chat") {
        session = renameChatSession(session.id, deriveSessionTitle(parsedBody.message));
      }
    } else {
      session = createChatSession(deriveSessionTitle(parsedBody.message));
      created = true;
    }
  } catch (error) {
    if (error instanceof NotFoundError) {
      return Response.json({ error: error.message }, { status: 404 });
    }
    console.error(error);
    return Response.json({ error: "Could not open chat session" }, { status: 500 });
  }

  appendChatMessage({
    sessionId: session.id,
    role: "user",
    content: parsedBody.message,
  });

  const systemPrompt = buildSystemPrompt(parsedBody.context);
  const turnMessages: ProviderTurnMessage[] = [
    ...historyToProviderMessages(priorMessages),
    { role: "user", text: parsedBody.message },
  ];

  const activeSession = session;
  const sessionCreated = created;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: ChatStreamEvent) => {
        try {
          controller.enqueue(formatSse(event));
        } catch {
          // Stream already closed by client
        }
      };

      send({
        type: "session",
        sessionId: activeSession.id,
        title: activeSession.title,
        created: sessionCreated,
      });

      let accumulatedText = "";
      const allToolCalls: StoredToolCall[] = [];
      let mutated = false;
      let hitToolLimit = false;
      let lastTextTruncated = false;

      const emitTextChunk = (chunk: string) => {
        if (!chunk) return;
        accumulatedText += chunk;
        send({ type: "text", delta: chunk });
      };

      const appendNotice = (notice: string) => {
        const prefix = accumulatedText.trim() ? "\n\n" : "";
        emitTextChunk(`${prefix}${notice}`);
      };

      const streamTurnWithSeparator = async (disableToolUse = false) => {
        const hadTextBeforeRound = accumulatedText.length > 0;
        let handledRoundStart = false;

        return streamProviderTurn({
          config,
          systemPrompt,
          messages: turnMessages,
          tools: CHAT_TOOLS,
          disableToolUse,
          signal: request.signal,
          onTextDelta: (delta) => {
            if (!delta) return;
            if (!handledRoundStart) {
              handledRoundStart = true;
              if (hadTextBeforeRound && !accumulatedText.endsWith("\n")) {
                emitTextChunk("\n\n");
              }
            }
            emitTextChunk(delta);
          },
        });
      };

      try {
        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
          if (request.signal.aborted) break;

          const result = await streamTurnWithSeparator(false);

          if (result.toolCalls.length === 0) {
            lastTextTruncated = Boolean(result.truncatedByMaxTokens);
            break;
          }

          turnMessages.push({
            role: "assistant",
            text: result.text,
            toolCalls: result.toolCalls,
            rawGeminiParts: result.rawGeminiParts,
          });

          const roundToolResults: { callId: string; name: string; content: string; isError: boolean }[] = [];

          for (const tc of result.toolCalls) {
            const def = getChatTool(tc.name);
            send({
              type: "tool_start",
              id: tc.id,
              name: tc.name,
              args: tc.args,
              label: def ? def.pendingLabel(tc.args) : `Running ${tc.name}…`,
              kind: def?.kind ?? "read",
            });

            // Never execute a tool when its JSON arguments failed to parse or were truncated.
            const executed: StoredToolCall = tc.parseError
              ? {
                  id: tc.id,
                  name: tc.name,
                  args: tc.args,
                  ok: false,
                  kind: def?.kind ?? "read",
                  summary: `${tc.name}: invalid tool arguments`,
                  error: tc.parseError,
                }
              : runChatTool(tc.id, tc.name, tc.args);

            allToolCalls.push(executed);
            if (executed.ok && executed.kind === "write") {
              mutated = true;
            }

            send({ type: "tool_result", toolCall: executed });
            roundToolResults.push({
              callId: tc.id,
              name: tc.name,
              content: serializeToolOutput(executed),
              isError: !executed.ok,
            });
          }

          turnMessages.push({ role: "tool_results", results: roundToolResults });

          if (round === MAX_TOOL_ROUNDS - 1) {
            hitToolLimit = true;
          }
        }

        // If the final round still executed tools, attempt one tool-disabled wrap-up turn locally;
        // even if that wrap-up fails, log it and still emit the limit notice and `done` (preserving `mutated`).
        if (hitToolLimit && !request.signal.aborted) {
          let wrapUpFailed = false;
          try {
            const wrapUp = await streamTurnWithSeparator(true);
            lastTextTruncated = Boolean(wrapUp.truncatedByMaxTokens);
          } catch (wrapUpError) {
            if (!request.signal.aborted) {
              wrapUpFailed = true;
              console.error("Chat wrap-up turn after tool limit failed:", wrapUpError);
            }
          }
          if (!request.signal.aborted) {
            appendNotice(wrapUpFailed ? TOOL_LIMIT_WRAPUP_FAILED_NOTICE : TOOL_LIMIT_NOTICE);
          }
        }

        if (lastTextTruncated && !request.signal.aborted) {
          appendNotice(MAX_TOKENS_NOTICE);
        }

        const finalContent =
          accumulatedText.trim() ||
          (allToolCalls.length > 0 ? allToolCalls.map((t) => `• ${t.summary}`).join("\n") : "");

        const { message: savedMessage, sessionDeleted, saveError } = trySaveAssistantTurn(
          activeSession.id,
          finalContent,
          allToolCalls,
        );

        if (sessionDeleted) {
          send({ type: "error", message: "This chat session was deleted before the reply finished.", mutated });
        } else if (saveError) {
          console.error("Failed to save assistant reply:", saveError);
          send({ type: "error", message: saveError, mutated });
        } else {
          send({
            type: "done",
            sessionId: activeSession.id,
            messageId: savedMessage?.id ?? null,
            title: activeSession.title,
            mutated,
          });
        }
      } catch (error) {
        const { sessionDeleted, saveError } = trySaveAssistantTurn(activeSession.id, accumulatedText, allToolCalls);
        if (saveError) {
          console.error("Failed to save partial assistant reply:", saveError);
        }
        if (!request.signal.aborted) {
          const baseMessage = sessionDeleted
            ? "This chat session was deleted before the reply finished."
            : error instanceof Error
              ? error.message
              : "Chat request failed";
          const message = saveError ? `${baseMessage} (${saveError})` : baseMessage;
          send({ type: "error", message, mutated });
        }
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
