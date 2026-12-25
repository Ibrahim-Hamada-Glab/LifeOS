import { asc, count, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { chatMessages, chatSessions } from "@/db/schema";
import { found } from "@/services/errors";
import {
  DEFAULT_SESSION_LIST_LIMIT,
  MAX_SESSION_TITLE,
  type ChatMessageDTO,
  type ChatSessionDTO,
  type StoredToolCall,
} from "./types";

export { DEFAULT_SESSION_LIST_LIMIT, MAX_SESSION_TITLE };

export function deriveSessionTitle(message: string): string {
  const singleLine = message.replace(/\s+/g, " ").trim();
  if (!singleLine) return "New chat";
  if (singleLine.length <= MAX_SESSION_TITLE) return singleLine;
  return `${singleLine.slice(0, MAX_SESSION_TITLE - 1).trimEnd()}…`;
}

export async function listChatSessions(limit = DEFAULT_SESSION_LIST_LIMIT, offset = 0): Promise<ChatSessionDTO[]> {
  const db = await getDb();
  return db
    .select()
    .from(chatSessions)
    .orderBy(desc(chatSessions.updatedAt), desc(chatSessions.createdAt))
    .limit(limit)
    .offset(offset)
    .all();
}

export async function countChatSessions(): Promise<number> {
  const db = await getDb();
  return (await db.select({ value: count() }).from(chatSessions).get())?.value ?? 0;
}

export async function getChatSession(id: string): Promise<ChatSessionDTO> {
  const db = await getDb();
  return found(await db.select().from(chatSessions).where(eq(chatSessions.id, id)).get(), "Chat session");
}

function normalizeToolCalls(raw: unknown[] | null): StoredToolCall[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  return raw as StoredToolCall[];
}

function mapMessageRow(row: typeof chatMessages.$inferSelect): ChatMessageDTO {
  return {
    id: row.id,
    sessionId: row.sessionId,
    role: row.role,
    content: row.content,
    toolCalls: normalizeToolCalls(row.toolCalls),
    createdAt: row.createdAt,
  };
}

export async function listChatMessages(sessionId: string): Promise<ChatMessageDTO[]> {
  const db = await getDb();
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
  const db = await getDb();
  const rows = await db
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.sessionId, sessionId))
    .orderBy(desc(chatMessages.createdAt), sql`rowid DESC`)
    .limit(limit)
    .all();

  return rows.reverse().map(mapMessageRow);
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
  const db = await getDb();
  return db.insert(chatSessions).values({ title: cleanTitle }).returning().get();
}

export async function renameChatSession(id: string, title: string): Promise<ChatSessionDTO> {
  const cleanTitle = title.trim().slice(0, MAX_SESSION_TITLE) || "New chat";
  const db = await getDb();
  const row = await db
    .update(chatSessions)
    .set({ title: cleanTitle, updatedAt: new Date().toISOString() })
    .where(eq(chatSessions.id, id))
    .returning()
    .get();
  return found(row, "Chat session");
}

export async function deleteChatSession(id: string): Promise<void> {
  const db = await getDb();
  found(
    await db.delete(chatSessions).where(eq(chatSessions.id, id)).returning({ id: chatSessions.id }).get(),
    "Chat session",
  );
}

export async function appendChatMessage(input: {
  sessionId: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  toolCalls?: StoredToolCall[] | null;
}): Promise<ChatMessageDTO> {
  const now = new Date().toISOString();
  const db = await getDb();
  const [[row]] = await db.batch([
    db
      .insert(chatMessages)
      .values({
        sessionId: input.sessionId,
        role: input.role,
        content: input.content,
        toolCalls: input.toolCalls && input.toolCalls.length > 0 ? input.toolCalls : null,
        createdAt: now,
      })
      .returning(),
    db.update(chatSessions).set({ updatedAt: now }).where(eq(chatSessions.id, input.sessionId)),
  ]);

  return mapMessageRow(row);
}
