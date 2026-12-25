import { and, desc, or, sql, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { z } from "zod";
import { habits, journalEntries, pages, projects, tasks } from "@/db/schema";
import { MAX_SEARCH } from "@/lib/limits";
import { getScope } from "./scope";

const LIMIT_PER_TYPE = 6;
const SNIPPET_LENGTH = 120;
const SNIPPET_LEAD = 40;

export const searchQuerySchema = z.object({ q: z.string().trim().max(MAX_SEARCH).default("") });

export type SearchResult = {
  type: "page" | "task" | "project" | "habit" | "journal";
  id: string;
  title: string;
  snippet: string;
};

/** Finds the text in notes, tasks, projects, habits and journal entries. */
export async function search(query: string): Promise<SearchResult[]> {
  if (!query) return [];
  const { db, own } = await getScope();
  const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`;
  const matches = (column: SQLiteColumn): SQL => sql`${column} LIKE ${pattern} ESCAPE '\\'`;
  // Cut the snippet in SQL so long notes are never loaded in full.
  const snippet = (column: SQLiteColumn) =>
    sql<string>`substr(${column}, max(1, instr(lower(${column}), lower(${query})) - ${SNIPPET_LEAD}), ${SNIPPET_LENGTH})`;

  const pageQuery = db
    .select({ id: pages.id, title: pages.title, snippet: snippet(pages.content) })
    .from(pages)
    .where(and(own(pages), or(matches(pages.title), matches(pages.content))))
    .orderBy(desc(pages.updatedAt))
    .limit(LIMIT_PER_TYPE);
  const taskQuery = db
    .select({ id: tasks.id, title: tasks.title, snippet: snippet(tasks.description) })
    .from(tasks)
    .where(and(own(tasks), or(matches(tasks.title), matches(tasks.description))))
    .orderBy(desc(tasks.updatedAt))
    .limit(LIMIT_PER_TYPE);
  const projectQuery = db
    .select({ id: projects.id, title: projects.title, snippet: snippet(projects.description) })
    .from(projects)
    .where(and(own(projects), or(matches(projects.title), matches(projects.description))))
    .orderBy(desc(projects.createdAt))
    .limit(LIMIT_PER_TYPE);
  const habitQuery = db
    .select({ id: habits.id, title: habits.title, snippet: sql<string>`''` })
    .from(habits)
    .where(and(own(habits), matches(habits.title)))
    .limit(LIMIT_PER_TYPE);
  const journalQuery = db
    .select({ id: journalEntries.id, title: journalEntries.date, snippet: snippet(journalEntries.content) })
    .from(journalEntries)
    .where(and(own(journalEntries), or(matches(journalEntries.date), matches(journalEntries.content))))
    .orderBy(desc(journalEntries.date))
    .limit(LIMIT_PER_TYPE);

  const [pageRows, taskRows, projectRows, habitRows, journalRows] = await db.batch([
    pageQuery,
    taskQuery,
    projectQuery,
    habitQuery,
    journalQuery,
  ]);

  const label = (type: SearchResult["type"], rows: Omit<SearchResult, "type">[]) =>
    rows.map((row) => ({ type, ...row }));
  return [
    ...label("page", pageRows),
    ...label("task", taskRows),
    ...label("project", projectRows),
    ...label("habit", habitRows),
    ...label("journal", journalRows),
  ];
}
