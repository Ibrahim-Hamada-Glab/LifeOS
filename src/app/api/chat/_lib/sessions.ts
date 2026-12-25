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

export function listChatSessions(limit = DEFAULT_SESSION_LIST_LIMIT, offset = 0): ChatSessionDTO[] {
  return getDb()
    .select()
    .from(chatSessions)
    .orderBy(desc(chatSessions.updatedAt), desc(chatSessions.createdAt))
    .limit(limit)
    .offset(offset)
    .all();
}

export function countChatSessions(): number {
  return getDb().select({ value: count() }).from(chatSessions).get()?.value ?? 0;
}

export function getChatSession(id: string): ChatSessionDTO {
  return found(getDb().select().from(chatSessions).where(eq(chatSessions.id, id)).get(), "Chat session");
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

export function listChatMessages(sessionId: string): ChatMessageDTO[] {
  const rows = getDb()
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.sessionId, sessionId))
    .orderBy(asc(chatMessages.createdAt), sql`rowid ASC`)
    .all();

  return rows.map(mapMessageRow);
}

/** Fetches only the most recent `limit` messages for LLM context, returned in chronological order. */
export function listRecentChatMessages(sessionId: string, limit: number): ChatMessageDTO[] {
  const rows = getDb()
    .select()
    .from(chatMessages)
    .where(eq(chatMessages.sessionId, sessionId))
    .orderBy(desc(chatMessages.createdAt), sql`rowid DESC`)
    .limit(limit)
    .all();

  return rows.reverse().map(mapMessageRow);
}

export function getChatSessionWithMessages(id: string): {
  session: ChatSessionDTO;
  messages: ChatMessageDTO[];
} {
  const session = getChatSession(id);
  return { session, messages: listChatMessages(id) };
}

export function createChatSession(title = "New chat"): ChatSessionDTO {
  const cleanTitle = title.trim().slice(0, MAX_SESSION_TITLE) || "New chat";
  return getDb().insert(chatSessions).values({ title: cleanTitle }).returning().get();
}

export function renameChatSession(id: string, title: string): ChatSessionDTO {
  const cleanTitle = title.trim().slice(0, MAX_SESSION_TITLE) || "New chat";
  const row = getDb()
    .update(chatSessions)
    .set({ title: cleanTitle, updatedAt: new Date().toISOString() })
    .where(eq(chatSessions.id, id))
    .returning()
    .get();
  return found(row, "Chat session");
}

export function deleteChatSession(id: string): void {
  found(
    getDb().delete(chatSessions).where(eq(chatSessions.id, id)).returning({ id: chatSessions.id }).get(),
    "Chat session",
  );
}

export function appendChatMessage(input: {
  sessionId: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  toolCalls?: StoredToolCall[] | null;
}): ChatMessageDTO {
  const now = new Date().toISOString();
  const row = getDb().transaction(
    (tx) => {
      const inserted = tx
        .insert(chatMessages)
        .values({
          sessionId: input.sessionId,
          role: input.role,
          content: input.content,
          toolCalls: input.toolCalls && input.toolCalls.length > 0 ? input.toolCalls : null,
          createdAt: now,
        })
        .returning()
        .get();

      tx.update(chatSessions).set({ updatedAt: now }).where(eq(chatSessions.id, input.sessionId)).run();
      return inserted;
    },
    { behavior: "immediate" },
  );

  return mapMessageRow(row);
}
