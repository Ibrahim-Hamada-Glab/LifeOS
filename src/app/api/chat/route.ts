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
  listChatMessages,
  renameChatSession,
} from "./_lib/sessions";
import { getAiSettings } from "./_lib/settings";
import { CHAT_TOOLS, getChatTool, runChatTool } from "./_lib/tools";
import type { ChatMessageDTO, ChatStreamEvent, StoredToolCall } from "./_lib/types";

export const dynamic = "force-dynamic";

const MAX_HISTORY_MESSAGES = 30;
const MAX_TOOL_ROUNDS = 8;
const MAX_TOOL_OUTPUT_CHARS = 16_000;

const chatRequestSchema = z.strictObject({
  sessionId: idSchema.nullable().optional(),
  message: z.string().trim().min(1, "Enter a message").max(16_000),
  context: z
    .object({
      noteId: idSchema.nullable().optional(),
      projectId: idSchema.nullable().optional(),
      pathname: z.string().max(300).nullable().optional(),
    })
    .optional(),
});

function formatSse(event: ChatStreamEvent): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`);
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
  const recent = history.slice(-MAX_HISTORY_MESSAGES);
  const turns: ProviderTurnMessage[] = [];
  for (const msg of recent) {
    if (msg.role === "user") {
      turns.push({ role: "user", text: msg.content });
    } else if (msg.role === "assistant") {
      const toolSummary =
        msg.toolCalls && msg.toolCalls.length > 0
          ? `\n\n[Workspace actions performed: ${msg.toolCalls.map((t) => t.summary).join("; ")}]`
          : "";
      turns.push({ role: "assistant", text: `${msg.content}${toolSummary}`.trim() });
    }
  }
  return turns;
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

  let session;
  let created = false;
  let priorMessages: ChatMessageDTO[] = [];

  try {
    if (parsedBody.sessionId) {
      session = getChatSession(parsedBody.sessionId);
      priorMessages = listChatMessages(session.id);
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

  // Persist user message immediately so the thread is saved even if the stream is interrupted.
  appendChatMessage({
    sessionId: session.id,
    role: "user",
    content: parsedBody.message,
  });

  const config = getAiSettings();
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

      try {
        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
          if (request.signal.aborted) break;

          const hadTextBeforeRound = accumulatedText.length > 0;
          let emittedSeparator = false;

          const result = await streamProviderTurn({
            config,
            systemPrompt,
            messages: turnMessages,
            tools: CHAT_TOOLS,
            signal: request.signal,
            onTextDelta: (delta) => {
              if (!delta) return;
              if (hadTextBeforeRound && !emittedSeparator && !accumulatedText.endsWith("\n")) {
                const sep = "\n\n";
                accumulatedText += sep;
                send({ type: "text", delta: sep });
                emittedSeparator = true;
              }
              accumulatedText += delta;
              send({ type: "text", delta });
            },
          });

          if (result.toolCalls.length === 0) {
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

            const executed = runChatTool(tc.id, tc.name, tc.args);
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
        }

        const finalContent =
          accumulatedText.trim() ||
          (allToolCalls.length > 0
            ? allToolCalls.map((t) => `• ${t.summary}`).join("\n")
            : "");

        const savedMessage = appendChatMessage({
          sessionId: activeSession.id,
          role: "assistant",
          content: finalContent,
          toolCalls: allToolCalls,
        });

        send({
          type: "done",
          sessionId: activeSession.id,
          messageId: savedMessage.id,
          title: activeSession.title,
          mutated,
        });
      } catch (error) {
        if (request.signal.aborted) {
          if (accumulatedText.trim() || allToolCalls.length > 0) {
            appendChatMessage({
              sessionId: activeSession.id,
              role: "assistant",
              content: accumulatedText.trim(),
              toolCalls: allToolCalls,
            });
          }
        } else {
          if (accumulatedText.trim() || allToolCalls.length > 0) {
            appendChatMessage({
              sessionId: activeSession.id,
              role: "assistant",
              content: accumulatedText.trim(),
              toolCalls: allToolCalls,
            });
          }
          const message = error instanceof Error ? error.message : "Chat request failed";
          send({ type: "error", message });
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
