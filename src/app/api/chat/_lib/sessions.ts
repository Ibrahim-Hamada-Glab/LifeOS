import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import { chatMessages, chatSessions } from "@/db/schema";
import { found } from "@/services/errors";
import { getOwnerDb } from "@/services/scope";
import {
  DEFAULT_SESSION_LIST_LIMIT,
  MAX_SESSION_TITLE,
  isRunningStatus,
  type ChatMessageDTO,
  type ChatMessageStatus,
  type ChatSessionDTO,
  type StoredToolCall,
} from "./types";

export { DEFAULT_SESSION_LIST_LIMIT, MAX_SESSION_TITLE };

/** A running reply saves about once a second, so a longer silence means its server is gone. */
const REPLY_TIMEOUT_MS = 30_000;

export type ReplyProgress = { content: string; toolCalls: StoredToolCall[] };

export function deriveSessionTitle(message: string): string {
  const singleLine = message.replace(/\s+/g, " ").trim();
  if (!singleLine) return "New chat";
  if (singleLine.length <= MAX_SESSION_TITLE) return singleLine;
  return `${singleLine.slice(0, MAX_SESSION_TITLE - 1).trimEnd()}…`;
}

export async function listChatSessions(limit = DEFAULT_SESSION_LIST_LIMIT, offset = 0): Promise<ChatSessionDTO[]> {
  const db = await getOwnerDb();
  return db
    .select()
    .from(chatSessions)
    .orderBy(desc(chatSessions.updatedAt), desc(chatSessions.createdAt))
    .limit(limit)
    .offset(offset)
    .all();
}

export async function countChatSessions(): Promise<number> {
  const db = await getOwnerDb();
  return (await db.select({ value: count() }).from(chatSessions).get())?.value ?? 0;
}

export async function getChatSession(id: string): Promise<ChatSessionDTO> {
  const db = await getOwnerDb();
  return found(await db.select().from(chatSessions).where(eq(chatSessions.id, id)).get(), "Chat session");
}

function normalizeToolCalls(raw: unknown[] | null): StoredToolCall[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  return raw as StoredToolCall[];
}

function currentStatus({ status, heartbeatAt }: typeof chatMessages.$inferSelect): ChatMessageStatus {
  if (!isRunningStatus(status)) return status;
  const silentFor = Date.now() - Date.parse(heartbeatAt ?? "");
  return silentFor <= REPLY_TIMEOUT_MS ? status : "interrupted";
}

function mapMessageRow(row: typeof chatMessages.$inferSelect): ChatMessageDTO {
  return {
    id: row.id,
    sessionId: row.sessionId,
    role: row.role,
    content: row.content,
    toolCalls: normalizeToolCalls(row.toolCalls),
    status: currentStatus(row),
    error: row.error,
    createdAt: row.createdAt,
  };
}

export async function listChatMessages(sessionId: string): Promise<ChatMessageDTO[]> {
  const db = await getOwnerDb();
  const rows = await db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.sessionId, sessionId))
    .orderBy(asc(chatMessages.createdAt), sql`rowid ASC`)
    .all();

  return rows.map(mapMessageRow);
}

/** Fetches only the most recent `limit` messages for LLM context, returned in chronological order. */
export async function listRecentChatMessages(sessionId: string, limit: number): Promise<ChatMessageDTO[]> {
  const db = await getOwnerDb();
  const rows = await db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.sessionId, sessionId))
    .orderBy(desc(chatMessages.createdAt), sql`rowid DESC`)
    .limit(limit)
    .all();

  return rows.reverse().map(mapMessageRow);
}

export async function getLatestChatMessage(sessionId: string): Promise<ChatMessageDTO> {
  return found((await listRecentChatMessages(sessionId, 1))[0], "Chat message");
}

export async function getChatSessionWithMessages(id: string): Promise<{
  session: ChatSessionDTO;
  messages: ChatMessageDTO[];
}> {
  const session = await getChatSession(id);
  return { session, messages: await listChatMessages(id) };
}

export async function createChatSession(title = "New chat"): Promise<ChatSessionDTO> {
  const cleanTitle = title.trim().slice(0, MAX_SESSION_TITLE) || "New chat";
  const db = await getOwnerDb();
  return db.insert(chatSessions).values({ title: cleanTitle }).returning().get();
}

export async function renameChatSession(id: string, title: string): Promise<ChatSessionDTO> {
  const cleanTitle = title.trim().slice(0, MAX_SESSION_TITLE) || "New chat";
  const db = await getOwnerDb();
  const row = await db
    .update(chatSessions)
    .set({ title: cleanTitle, updatedAt: new Date().toISOString() })
    .where(eq(chatSessions.id, id))
    .returning()
    .get();
  return found(row, "Chat session");
}

export async function deleteChatSession(id: string): Promise<void> {
  const db = await getOwnerDb();
  found(
    await db.delete(chatSessions).where(eq(chatSessions.id, id)).returning({ id: chatSessions.id }).get(),
    "Chat session",
  );
}

const storedToolCalls = (toolCalls: StoredToolCall[]) => (toolCalls.length > 0 ? toolCalls : null);

/**
 * Saves the user's message together with an empty reply to fill in. Returns the id of the reply,
 * or null when another reply is still running in this chat.
 */
export async function startReply(sessionId: string, userMessage: string): Promise<string | null> {
  const now = new Date();
  const nowIso = now.toISOString();
  const aliveSince = new Date(now.getTime() - REPLY_TIMEOUT_MS).toISOString();
  const replyId = crypto.randomUUID();
  // Checked inside the inserts, so two requests at the same moment cannot both start a reply.
  const noReplyRunning = sql`NOT EXISTS (
    SELECT 1 FROM chatMessages
    WHERE sessionId = ${sessionId} AND status IN ('streaming', 'stopping') AND heartbeatAt >= ${aliveSince}
  )`;
  const db = await getOwnerDb();
  const [, , inserted] = await db.batch([
    db.update(chatSessions).set({ updatedAt: nowIso }).where(and(eq(chatSessions.id, sessionId), noReplyRunning)),
    db.run(sql`INSERT INTO chatMessages (id, sessionId, role, content, createdAt)
      SELECT ${crypto.randomUUID()}, ${sessionId}, 'user', ${userMessage}, ${nowIso} WHERE ${noReplyRunning}`),
    db.run(sql`INSERT INTO chatMessages (id, sessionId, role, status, heartbeatAt, createdAt)
      SELECT ${replyId}, ${sessionId}, 'assistant', 'streaming', ${nowIso}, ${nowIso} WHERE ${noReplyRunning}`),
  ]);
  return inserted.rowsAffected > 0 ? replyId : null;
}

/** Saves a running reply. Returns its status, or null when the chat was deleted. */
export async function saveReplyProgress(messageId: string, { content, toolCalls }: ReplyProgress) {
  const db = await getOwnerDb();
  const row = await db
    .update(chatMessages)
    .set({ content, toolCalls: storedToolCalls(toolCalls), heartbeatAt: new Date().toISOString() })
    .where(eq(chatMessages.id, messageId))
    .returning({ status: chatMessages.status })
    .get();
  return row?.status ?? null;
}

/** Saves the end result of a reply. Returns false when the chat was deleted. */
export async function finishReply(
  messageId: string,
  sessionId: string,
  { content, toolCalls, status, error }: ReplyProgress & { status: "complete" | "stopped" | "failed"; error: string | null },
): Promise<boolean> {
  const db = await getOwnerDb();
  const [rows] = await db.batch([
    db
      .update(chatMessages)
      .set({ content, toolCalls: storedToolCalls(toolCalls), status, error })
      .where(eq(chatMessages.id, messageId))
      .returning({ id: chatMessages.id }),
    db.update(chatSessions).set({ updatedAt: new Date().toISOString() }).where(eq(chatSessions.id, sessionId)),
  ]);
  return rows.length > 0;
}

/** Removes a reply that ended without any content. Returns false when the chat was deleted. */
export async function discardReply(messageId: string, sessionId: string): Promise<boolean> {
  const db = await getOwnerDb();
  // Looks for the chat instead of counting deleted rows, so a repeated call gives the same answer.
  const [, sessions] = await db.batch([
    db.delete(chatMessages).where(eq(chatMessages.id, messageId)),
    db.select({ id: chatSessions.id }).from(chatSessions).where(eq(chatSessions.id, sessionId)),
  ]);
  return sessions.length > 0;
}

/** Marks the running reply of a chat to be stopped. Does nothing when no reply is running. */
export async function requestReplyStop(sessionId: string): Promise<void> {
  await getChatSession(sessionId);
  const db = await getOwnerDb();
  await db
    .update(chatMessages)
    .set({ status: "stopping" })
    .where(and(eq(chatMessages.sessionId, sessionId), eq(chatMessages.status, "streaming")));
}
