import { after } from "next/server";
import { z } from "zod";
import { runWithTimeZone, timeZoneFromRequest } from "@/lib/timezone";
import { NotFoundError } from "@/services/errors";
import { idSchema } from "@/services/validation";
import { buildSystemPrompt } from "./_lib/prompt";
import { streamProviderTurn, type ProviderTurnMessage } from "./_lib/providers";
import { startReplySaver } from "./_lib/reply-saver";
import {
  createChatSession,
  deriveSessionTitle,
  discardReply,
  finishReply,
  getChatSession,
  listRecentChatMessages,
  renameChatSession,
  startReply,
} from "./_lib/sessions";
import { getAiSettings, validateProviderReady } from "./_lib/settings";
import { CHAT_TOOLS, getChatTool, runChatTool } from "./_lib/tools";
import type { ChatMessageDTO, ChatStreamEvent, StoredToolCall } from "./_lib/types";

export const dynamic = "force-dynamic";
/** Seconds a reply may take on Vercel, including after the browser has left. */
export const maxDuration = 300;

const MAX_HISTORY_MESSAGES = 30;
/** The user's message and the empty reply that startReply adds. */
const NEW_TURN_MESSAGES = 2;
const MAX_TOOL_ROUNDS = 8;
const MAX_TOOL_OUTPUT_CHARS = 16_000;
const MAX_USER_MESSAGE_CHARS = 16_000;
const MAX_PATHNAME_CHARS = 300;
/** The end of a reply is saved only once, so a short database problem must not lose it. */
const RESULT_SAVE_RETRY_DELAYS_MS = [500, 1500];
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

type ReplyResult = {
  content: string;
  toolCalls: StoredToolCall[];
  stopped: boolean;
  error: string | null;
};

/** Saves how a reply ended; never throws, so the browser can always be told. */
async function trySaveResult(
  messageId: string,
  sessionId: string,
  { content, toolCalls, stopped, error }: ReplyResult,
): Promise<{ savedId: string | null; sessionDeleted: boolean; saveError: string | null }> {
  const trimmed = content.trim();
  const isEmpty = !trimmed && toolCalls.length === 0 && error === null;
  const status = error !== null ? "failed" : stopped ? "stopped" : "complete";
  let saveError = "";
  for (const delay of [0, ...RESULT_SAVE_RETRY_DELAYS_MS]) {
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      const found = isEmpty
        ? await discardReply(messageId, sessionId)
        : await finishReply(messageId, sessionId, { content: trimmed, toolCalls, status, error });
      return { savedId: found && !isEmpty ? messageId : null, sessionDeleted: !found, saveError: null };
    } catch (cause) {
      console.error("Failed to save assistant reply:", cause);
      saveError = cause instanceof Error ? cause.message : "Database write failed";
    }
  }
  return { savedId: null, sessionDeleted: false, saveError: `Could not save assistant reply (${saveError}).` };
}

export async function POST(request: Request): Promise<Response> {
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "Send the body as application/json", code: "wrongMediaType" }, { status: 415 });
  }

  let parsedBody: z.infer<typeof chatRequestSchema>;
  try {
    const raw = await request.json();
    parsedBody = chatRequestSchema.parse(raw);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return Response.json({ error: z.prettifyError(error) }, { status: 400 });
    }
    return Response.json({ error: "The body is not valid JSON", code: "invalidJson" }, { status: 400 });
  }

  // Validate active provider readiness BEFORE creating a session or saving a user message.
  const config = await getAiSettings();
  const configError = validateProviderReady(config);
  if (configError) {
    return Response.json({ error: configError }, { status: 400 });
  }

  let session;
  let created = false;

  try {
    if (parsedBody.sessionId) {
      session = await getChatSession(parsedBody.sessionId);
      if (session.title === "New chat" && (await listRecentChatMessages(session.id, 1)).length === 0) {
        session = await renameChatSession(session.id, deriveSessionTitle(parsedBody.message));
      }
    } else {
      session = await createChatSession(deriveSessionTitle(parsedBody.message));
      created = true;
    }
  } catch (error) {
    if (error instanceof NotFoundError) {
      return Response.json({ error: error.message, code: error.code }, { status: 404 });
    }
    console.error(error);
    return Response.json({ error: "Could not open chat session", code: "chatOpenFailed" }, { status: 500 });
  }

  const timeZone = timeZoneFromRequest(request);
  const systemPrompt = await runWithTimeZone(timeZone, () => buildSystemPrompt(parsedBody.context));
  const activeSession = session;
  const sessionCreated = created;
  const startedId = await startReply(session.id, parsedBody.message);
  if (startedId === null) {
    return Response.json(
      { error: "A reply is still running in this chat. Wait for it to finish, or stop it first.", code: "replyRunning" },
      { status: 409 },
    );
  }
  const replyId = startedId;

  // Aborted by a Stop request, not by request.signal: the reply goes on when the browser leaves.
  const stopController = new AbortController();
  const { signal } = stopController;

  let finished: Promise<void> = Promise.resolve();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      finished = runWithTimeZone(timeZone, () => runReply(controller));
    },
  });
  // Keeps a serverless function alive until the reply is saved, even without a browser.
  after(finished);

  async function runReply(controller: ReadableStreamDefaultController<Uint8Array>) {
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
    const turnMessages: ProviderTurnMessage[] = [];
    let mutated = false;
    let hitToolLimit = false;
    let lastTextTruncated = false;

    const saver = startReplySaver({
      messageId: replyId,
      getProgress: () => ({ content: accumulatedText, toolCalls: allToolCalls }),
      onStop: () => stopController.abort(),
    });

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
        signal,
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

    let failure: string | null = null;
    try {
      // Read once no other reply is running, so the history has the end of the previous one.
      const recent = await listRecentChatMessages(activeSession.id, MAX_HISTORY_MESSAGES + NEW_TURN_MESSAGES);
      turnMessages.push(
        ...historyToProviderMessages(recent.slice(0, -NEW_TURN_MESSAGES)),
        { role: "user", text: parsedBody.message },
      );

      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        if (signal.aborted) break;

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
          if (signal.aborted) break;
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
            : await runChatTool(tc.id, tc.name, tc.args);

          allToolCalls.push(executed);
          if (executed.ok && executed.kind === "write") {
            mutated = true;
          }

          send({ type: "tool_result", toolCall: executed });
          await saver.saveNow();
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
      if (hitToolLimit && !signal.aborted) {
        let wrapUpFailed = false;
        try {
          const wrapUp = await streamTurnWithSeparator(true);
          lastTextTruncated = Boolean(wrapUp.truncatedByMaxTokens);
        } catch (wrapUpError) {
          if (!signal.aborted) {
            wrapUpFailed = true;
            console.error("Chat wrap-up turn after tool limit failed:", wrapUpError);
          }
        }
        if (!signal.aborted) {
          appendNotice(wrapUpFailed ? TOOL_LIMIT_WRAPUP_FAILED_NOTICE : TOOL_LIMIT_NOTICE);
        }
      }

      if (lastTextTruncated && !signal.aborted) {
        appendNotice(MAX_TOKENS_NOTICE);
      }
    } catch (error) {
      // Stopping makes the open provider request fail, which is not an error to report.
      if (!signal.aborted) failure = error instanceof Error ? error.message : "Chat request failed";
    }

    await saver.close();
    const toolSummaries = allToolCalls.map((t) => `• ${t.summary}`).join("\n");
    const { savedId, sessionDeleted, saveError } = await trySaveResult(replyId, activeSession.id, {
      content: accumulatedText.trim() || failure !== null || signal.aborted ? accumulatedText : toolSummaries,
      toolCalls: allToolCalls,
      stopped: signal.aborted,
      error: failure,
    });

    if (sessionDeleted) {
      send({ type: "error", message: "This chat session was deleted before the reply finished.", mutated });
    } else if (failure !== null || saveError) {
      const message = failure !== null && saveError ? `${failure} (${saveError})` : (failure ?? saveError)!;
      send({ type: "error", message, mutated });
    } else {
      send({
        type: "done",
        sessionId: activeSession.id,
        messageId: savedId,
        title: activeSession.title,
        mutated,
        stopped: signal.aborted,
      });
    }

    try {
      controller.close();
    } catch {
      // Already closed by the browser
    }
  }

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
