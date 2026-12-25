import { and, desc, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { brokenConstraint } from "@/db/errors";
import {
  INBOX_SOURCES,
  PROJECT_STATUSES,
  TASK_PRIORITIES,
  TASK_RECURRENCE_RULES,
  TASK_STATUSES,
  journalEntries,
  pages,
  projects,
} from "@/db/schema";
import { addDays, todayLocal } from "@/lib/date";
import { NotFoundError } from "@/services/errors";
import { getFocusStats, getTodayFocusMinutes } from "@/services/focus";
import { getHabit, habitLogSchema, listHabitLogs, listHabits, setHabitLog } from "@/services/habits";
import { countUnprocessedInbox, createInboxItem, createInboxItemSchema, listInboxItems } from "@/services/inbox";
import { getJournalEntry, listJournalEntries, saveJournalEntry, saveJournalSchema } from "@/services/journal";
import { createPage, createPageSchema, getPage, updatePage, updatePageSchema } from "@/services/pages";
import { getScope } from "@/services/scope";
import { search } from "@/services/search";
import { createTask, createTaskSchema, listTasks, taskFilterSchema, updateTask, updateTaskSchema } from "@/services/tasks";
import { dateSchema, idSchema } from "@/services/validation";
import type { StoredToolCall } from "./types";

const MAX_RECENT_JOURNAL_ENTRIES = 7;
const DEFAULT_HABIT_LOOKBACK_DAYS = 6;
const MAX_TOOL_LIST_ROWS = 100;
const { content: _pageContent, ...pageSummaryColumns } = getTableColumns(pages);

export type JsonSchema = {
  type: "object" | "string" | "boolean" | "integer" | "number" | "array";
  description?: string;
  enum?: readonly string[];
  items?: JsonSchema;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  nullable?: boolean;
};

export type ChatToolDefinition = {
  name: string;
  kind: "read" | "write";
  description: string;
  parameters: JsonSchema;
  pendingLabel: (args: Record<string, unknown>) => string;
  execute: (args: Record<string, unknown>) => Promise<{ summary: string; result: unknown }>;
};

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

function stringArg(args: Record<string, unknown>, key: string): string {
  return typeof args[key] === "string" ? args[key].trim() : "";
}

/** Normalizes LLM-produced tool arguments: drops undefined keys and turns empty strings into null for nullable fields. */
export function normalizeArgs(
  args: Record<string, unknown>,
  nullableFields: readonly string[] = [],
  allowedKeys?: readonly string[],
): Record<string, unknown> {
  const nullable = new Set(nullableFields);
  const allowed = allowedKeys ? new Set(allowedKeys) : null;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined) continue;
    if (allowed && !allowed.has(key)) continue;
    if (nullable.has(key) && value === "") {
      out[key] = null;
    } else if (!nullable.has(key) && value === null) {
      continue;
    } else {
      out[key] = value;
    }
  }
  return out;
}

async function queryPagesFiltered(filter: { projectId?: string; favoritesOnly?: boolean; tag?: string } = {}) {
  const needle = filter.tag?.toLowerCase();
  const { db, own } = await getScope();
  const whereClause = and(
    own(pages),
    filter.projectId ? eq(pages.projectId, filter.projectId) : undefined,
    filter.favoritesOnly ? eq(pages.isFavorite, true) : undefined,
    needle ? sql`json_array_length(${pages.tags}) > 0` : undefined,
  );

  // SQLite lower() without ICU only folds ASCII, so tags are compared here, reading only ids and tags.
  if (needle) {
    const tagged = await db
      .select({ id: pages.id, tags: pages.tags })
      .from(pages)
      .where(whereClause)
      .orderBy(desc(pages.isFavorite), desc(pages.updatedAt))
      .all();
    const matchedIds = tagged.filter((row) => row.tags.some((tag) => tag.toLowerCase() === needle)).map((row) => row.id);

    const truncated = matchedIds.length > MAX_TOOL_LIST_ROWS;
    const pageIds = truncated ? matchedIds.slice(0, MAX_TOOL_LIST_ROWS) : matchedIds;
    if (pageIds.length === 0) return { items: [], truncated: false };

    const items = await db
      .select(pageSummaryColumns)
      .from(pages)
      .where(and(own(pages), inArray(pages.id, pageIds)))
      .orderBy(desc(pages.isFavorite), desc(pages.updatedAt))
      .all();
    return { items, truncated };
  }

  const rows = await db
    .select(pageSummaryColumns)
    .from(pages)
    .where(whereClause)
    .orderBy(desc(pages.isFavorite), desc(pages.updatedAt))
    .limit(MAX_TOOL_LIST_ROWS + 1)
    .all();

  const truncated = rows.length > MAX_TOOL_LIST_ROWS;
  return { items: truncated ? rows.slice(0, MAX_TOOL_LIST_ROWS) : rows, truncated };
}

async function queryProjectsFiltered(status?: (typeof PROJECT_STATUSES)[number]) {
  const { db, own } = await getScope();
  const rows = await db
    .select()
    .from(projects)
    .where(and(own(projects), status ? eq(projects.status, status) : undefined))
    .orderBy(desc(projects.createdAt))
    .limit(MAX_TOOL_LIST_ROWS + 1)
    .all();

  const truncated = rows.length > MAX_TOOL_LIST_ROWS;
  return { items: truncated ? rows.slice(0, MAX_TOOL_LIST_ROWS) : rows, truncated };
}

async function queryRecentJournalEntries(limit: number) {
  const { db, own } = await getScope();
  return db
    .select()
    .from(journalEntries)
    .where(own(journalEntries))
    .orderBy(desc(journalEntries.date))
    .limit(limit)
    .all();
}

/** All read and write workspace tools backed by `src/services/`. */
export const CHAT_TOOLS: readonly ChatToolDefinition[] = [
  // ── Read Tools ──────────────────────────────────────────────────────────
  {
    name: "get_today_summary",
    kind: "read",
    description:
      "Get a complete snapshot of today: tasks due today or overdue, habits and today's completion status, today's journal entry, active projects, and pinned notes.",
    parameters: {
      type: "object",
      properties: {},
    },
    pendingLabel: () => "Loading today's summary…",
    execute: async () => {
      const today = todayLocal();
      const dueOrOverdue = (await listTasks({ dueTo: today })).filter((t) => t.status !== "done");
      const dueToday = dueOrOverdue.filter((t) => t.dueDate === today);
      const overdue = dueOrOverdue.filter((t) => t.dueDate !== null && t.dueDate < today);
      const inProgress = await listTasks({ status: "in_progress" });

      const allHabits = await listHabits();
      const todayLogs = await listHabitLogs({ from: today, to: today });
      const logByHabit = new Map(todayLogs.map((l) => [l.habitId, l.completed]));
      const habits = allHabits.map((h) => ({
        id: h.id,
        title: h.title,
        icon: h.icon,
        completedToday: logByHabit.get(h.id) ?? false,
      }));

      let journal = null;
      try {
        journal = await getJournalEntry(today);
      } catch (err) {
        if (!(err instanceof NotFoundError)) throw err;
      }

      const activeProjects = (await queryProjectsFiltered("active")).items;
      const pinnedNotes = (await queryPagesFiltered({ favoritesOnly: true })).items;
      const [todayFocusMinutes, unprocessedInboxCount] = await Promise.all([
        getTodayFocusMinutes(today),
        countUnprocessedInbox(),
      ]);

      return {
        summary: `Loaded today's summary (${plural(dueToday.length, "task")} due today, ${plural(overdue.length, "overdue")})`,
        result: {
          date: today,
          dueToday,
          overdue,
          inProgress,
          habits,
          journal,
          activeProjects,
          pinnedNotes,
          todayFocusMinutes,
          unprocessedInboxCount,
        },
      };
    },
  },
  {
    name: "search_all",
    kind: "read",
    description: "Search across all notes, tasks, projects, habits, and journal entries for a keyword or phrase.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search text to look for across the workspace." },
      },
      required: ["query"],
    },
    pendingLabel: (args) => {
      const q = stringArg(args, "query");
      return q ? `Searching for "${q}"…` : "Searching workspace…";
    },
    execute: async (args) => {
      const { query } = z.object({ query: z.string().trim().min(1).max(200) }).parse(args);
      const results = await search(query);
      return {
        summary: `Searched "${query}" (${plural(results.length, "match", "matches")})`,
        result: results,
      };
    },
  },
  {
    name: "list_notes",
    kind: "read",
    description: "List notes (pages) with titles, tags, favorite status, and project links (without full body content).",
    parameters: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Optional project ID to filter notes by." },
        favoritesOnly: { type: "boolean", description: "If true, return only pinned/favorite notes." },
        tag: { type: "string", description: "Optional tag name to filter notes by." },
      },
    },
    pendingLabel: () => "Listing notes…",
    execute: async (args) => {
      const filter = z
        .object({
          projectId: idSchema.optional(),
          favoritesOnly: z.boolean().optional(),
          tag: z.string().trim().min(1).optional(),
        })
        .parse(args);

      const { items: notes, truncated } = await queryPagesFiltered({
        projectId: filter.projectId,
        favoritesOnly: filter.favoritesOnly,
        tag: filter.tag,
      });

      return {
        summary: truncated
          ? `Listed first ${notes.length} notes (more exist; refine filters)`
          : `Listed ${plural(notes.length, "note")}`,
        result: notes,
      };
    },
  },
  {
    name: "get_note",
    kind: "read",
    description: "Read the full content and metadata of a single note by its ID.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "The note (page) ID." },
      },
      required: ["id"],
    },
    pendingLabel: () => "Reading note…",
    execute: async (args) => {
      const { id } = z.object({ id: idSchema }).parse(args);
      const note = await getPage(id);
      return {
        summary: `Read note: ${note.title}`,
        result: note,
      };
    },
  },
  {
    name: "list_tasks",
    kind: "read",
    description: "List tasks, optionally filtered by status, project ID, or due date range (YYYY-MM-DD).",
    parameters: {
      type: "object",
      properties: {
        status: { type: "string", enum: TASK_STATUSES, description: "Filter by task status." },
        projectId: { type: "string", description: "Filter by project ID." },
        dueFrom: { type: "string", description: "Start of due date range (YYYY-MM-DD)." },
        dueTo: { type: "string", description: "End of due date range (YYYY-MM-DD)." },
      },
    },
    pendingLabel: () => "Listing tasks…",
    execute: async (args) => {
      const filter = taskFilterSchema.parse(args);
      const items = await listTasks(filter);
      return {
        summary: `Listed ${plural(items.length, "task")}`,
        result: items,
      };
    },
  },
  {
    name: "list_projects",
    kind: "read",
    description: "List projects, optionally filtered by status.",
    parameters: {
      type: "object",
      properties: {
        status: { type: "string", enum: PROJECT_STATUSES, description: "Optional project status filter." },
      },
    },
    pendingLabel: () => "Listing projects…",
    execute: async (args) => {
      const { status } = z.object({ status: z.enum(PROJECT_STATUSES).optional() }).parse(args);
      const { items, truncated } = await queryProjectsFiltered(status);
      return {
        summary: truncated
          ? `Listed first ${items.length} projects (more exist; refine filters)`
          : `Listed ${plural(items.length, "project")}`,
        result: items,
      };
    },
  },
  {
    name: "list_habits",
    kind: "read",
    description: "List all daily habits along with their completion logs for a date range (defaults to the past 7 days).",
    parameters: {
      type: "object",
      properties: {
        from: { type: "string", description: "Start date (YYYY-MM-DD). Defaults to 6 days ago." },
        to: { type: "string", description: "End date (YYYY-MM-DD). Defaults to today." },
      },
    },
    pendingLabel: () => "Listing habits…",
    execute: async (args) => {
      const { from, to } = z
        .object({
          from: dateSchema.optional(),
          to: dateSchema.optional(),
        })
        .parse(args);

      const endDate = to ?? todayLocal();
      const startDate = from ?? addDays(endDate, -DEFAULT_HABIT_LOOKBACK_DAYS);
      const allHabits = await listHabits();
      const logs = await listHabitLogs({ from: startDate, to: endDate });

      const logsByHabit = new Map<string, Array<{ date: string; completed: boolean }>>();
      for (const log of logs) {
        const list = logsByHabit.get(log.habitId) ?? [];
        list.push({ date: log.date, completed: log.completed });
        logsByHabit.set(log.habitId, list);
      }

      const result = allHabits.map((habit) => ({
        ...habit,
        logs: logsByHabit.get(habit.id) ?? [],
      }));

      return {
        summary: `Listed ${plural(allHabits.length, "habit")}`,
        result: { from: startDate, to: endDate, habits: result },
      };
    },
  },
  {
    name: "get_journal",
    kind: "read",
    description: "Read a journal entry for a specific date (YYYY-MM-DD) or list entries in a date range.",
    parameters: {
      type: "object",
      properties: {
        date: { type: "string", description: "Specific date to read (YYYY-MM-DD)." },
        from: { type: "string", description: "Range start date (YYYY-MM-DD)." },
        to: { type: "string", description: "Range end date (YYYY-MM-DD)." },
      },
    },
    pendingLabel: (args) => {
      const d = stringArg(args, "date");
      return d ? `Reading journal for ${d}…` : "Reading journal…";
    },
    execute: async (args) => {
      const { date, from, to } = z
        .object({
          date: dateSchema.optional(),
          from: dateSchema.optional(),
          to: dateSchema.optional(),
        })
        .parse(args);

      if (date) {
        try {
          const entry = await getJournalEntry(date);
          return { summary: `Read journal for ${date}`, result: entry };
        } catch (err) {
          if (err instanceof NotFoundError) {
            return { summary: `No journal entry for ${date}`, result: { date, entry: null } };
          }
          throw err;
        }
      }

      if (from || to) {
        const entries = await listJournalEntries({ from, to });
        return {
          summary: `Loaded ${plural(entries.length, "journal entry", "journal entries")}`,
          result: entries,
        };
      }

      const today = todayLocal();
      const recent = await queryRecentJournalEntries(MAX_RECENT_JOURNAL_ENTRIES);
      const todayEntry = recent.find((e) => e.date === today) ?? null;
      return {
        summary: todayEntry
          ? `Read today's journal (${today})`
          : `Loaded ${plural(recent.length, "recent journal entry", "recent journal entries")}`,
        result: { today, todayEntry, recentEntries: recent },
      };
    },
  },

  // ── Write Tools ─────────────────────────────────────────────────────────
  {
    name: "create_task",
    kind: "write",
    description: "Create a new task in LifeOS.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short, actionable task title." },
        description: { type: "string", description: "Optional task notes or details." },
        status: { type: "string", enum: TASK_STATUSES, description: "Task status (default: todo)." },
        priority: { type: "string", enum: TASK_PRIORITIES, description: "Task priority (default: medium)." },
        dueDate: { type: "string", nullable: true, description: "Optional due date in YYYY-MM-DD format, or null." },
        tags: { type: "array", items: { type: "string" }, description: "Optional list of tag names." },
        projectId: { type: "string", nullable: true, description: "Optional project ID to link this task to." },
        recurrenceRule: {
          type: "string",
          enum: TASK_RECURRENCE_RULES,
          description: "Optional recurrence rule (none, daily, weekly, monthly).",
        },
        recurrenceInterval: {
          type: "integer",
          description: "Optional repeat interval (default: 1, e.g., 2 for every 2 weeks).",
        },
      },
      required: ["title"],
    },
    pendingLabel: (args) => {
      const title = stringArg(args, "title");
      return title ? `Creating task: ${title}…` : "Creating task…";
    },
    execute: async (args) => {
      const cleaned = normalizeArgs(
        args,
        ["dueDate", "projectId"],
        [
          "title",
          "description",
          "status",
          "priority",
          "dueDate",
          "tags",
          "projectId",
          "order",
          "recurrenceRule",
          "recurrenceInterval",
        ],
      );
      const parsed = createTaskSchema.parse(cleaned);
      const task = await createTask(parsed);
      return {
        summary: `Created task: ${task.title}`,
        result: task,
      };
    },
  },
  {
    name: "update_task",
    kind: "write",
    description: "Update an existing task's title, description, status, priority, due date, tags, or project.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "The ID of the task to update." },
        title: { type: "string", description: "New task title." },
        description: { type: "string", description: "New task description." },
        status: { type: "string", enum: TASK_STATUSES, description: "New task status." },
        priority: { type: "string", enum: TASK_PRIORITIES, description: "New task priority." },
        dueDate: { type: "string", nullable: true, description: "New due date (YYYY-MM-DD) or null to clear." },
        tags: { type: "array", items: { type: "string" }, description: "Replacement list of tag names." },
        projectId: { type: "string", nullable: true, description: "New project ID or null to unlink." },
        recurrenceRule: {
          type: "string",
          enum: TASK_RECURRENCE_RULES,
          description: "New recurrence rule (none, daily, weekly, monthly).",
        },
        recurrenceInterval: {
          type: "integer",
          description: "New repeat interval (default: 1).",
        },
      },
      required: ["id"],
    },
    pendingLabel: () => "Updating task…",
    execute: async (args) => {
      const { id, ...rest } = args;
      const taskId = idSchema.parse(id);
      const cleaned = normalizeArgs(
        rest,
        ["dueDate", "projectId"],
        [
          "title",
          "description",
          "status",
          "priority",
          "dueDate",
          "tags",
          "projectId",
          "order",
          "recurrenceRule",
          "recurrenceInterval",
        ],
      );
      const patch = updateTaskSchema.parse(cleaned);
      const task = await updateTask(taskId, patch);
      return {
        summary: `Updated task: ${task.title}`,
        result: task,
      };
    },
  },
  {
    name: "complete_task",
    kind: "write",
    description: "Mark a task as completed (status = done).",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "The ID of the task to mark complete." },
      },
      required: ["id"],
    },
    pendingLabel: () => "Completing task…",
    execute: async (args) => {
      const { id } = z.object({ id: idSchema }).parse(args);
      const task = await updateTask(id, { status: "done" });
      return {
        summary: task.nextOccurrence?.dueDate
          ? `Completed task: ${task.title} (next scheduled for ${task.nextOccurrence.dueDate})`
          : `Completed task: ${task.title}`,
        result: task,
      };
    },
  },
  {
    name: "create_note",
    kind: "write",
    description: "Create a new Markdown note (page) in LifeOS.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Note title." },
        content: { type: "string", description: "Markdown content for the note." },
        icon: { type: "string", nullable: true, description: "Optional emoji or short icon." },
        parentId: { type: "string", nullable: true, description: "Optional parent note ID." },
        projectId: { type: "string", nullable: true, description: "Optional project ID." },
        tags: { type: "array", items: { type: "string" }, description: "Optional tag names." },
        isFavorite: { type: "boolean", description: "Whether to pin/favorite the note." },
      },
      required: ["title"],
    },
    pendingLabel: (args) => {
      const title = stringArg(args, "title");
      return title ? `Creating note: ${title}…` : "Creating note…";
    },
    execute: async (args) => {
      const cleaned = normalizeArgs(
        args,
        ["icon", "parentId", "projectId"],
        ["title", "content", "icon", "parentId", "projectId", "tags", "isFavorite"],
      );
      const parsed = createPageSchema.parse(cleaned);
      const note = await createPage(parsed);
      return {
        summary: `Created note: ${note.title}`,
        result: note,
      };
    },
  },
  {
    name: "update_note",
    kind: "write",
    description: "Update an existing note's title, content, icon, tags, favorite status, parent, or project.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "The note ID to update." },
        title: { type: "string", description: "Updated title." },
        content: { type: "string", description: "Updated Markdown content." },
        icon: { type: "string", nullable: true, description: "Updated icon or null." },
        parentId: { type: "string", nullable: true, description: "Updated parent note ID or null." },
        projectId: { type: "string", nullable: true, description: "Updated project ID or null." },
        tags: { type: "array", items: { type: "string" }, description: "Updated list of tags." },
        isFavorite: { type: "boolean", description: "Updated favorite/pinned flag." },
      },
      required: ["id"],
    },
    pendingLabel: () => "Updating note…",
    execute: async (args) => {
      const { id, ...rest } = args;
      const noteId = idSchema.parse(id);
      const cleaned = normalizeArgs(
        rest,
        ["icon", "parentId", "projectId"],
        ["title", "content", "icon", "parentId", "projectId", "tags", "isFavorite"],
      );
      const patch = updatePageSchema.parse(cleaned);
      const note = await updatePage(noteId, patch);
      return {
        summary: `Updated note: ${note.title}`,
        result: note,
      };
    },
  },
  {
    name: "log_habit",
    kind: "write",
    description: "Log whether a daily habit was completed on a given date (defaults to today and completed=true).",
    parameters: {
      type: "object",
      properties: {
        habitId: { type: "string", description: "The habit ID." },
        date: { type: "string", description: "Date in YYYY-MM-DD format (defaults to today)." },
        completed: { type: "boolean", description: "True to mark done, false to uncheck (defaults to true)." },
      },
      required: ["habitId"],
    },
    pendingLabel: () => "Logging habit…",
    execute: async (args) => {
      const normalized = habitLogSchema.parse({
        habitId: args.habitId,
        date: typeof args.date === "string" && args.date.trim() ? args.date.trim() : todayLocal(),
        completed: typeof args.completed === "boolean" ? args.completed : true,
      });
      const habit = await getHabit(normalized.habitId);
      const log = await setHabitLog(normalized);
      return {
        summary: `${log.completed ? "Logged" : "Unchecked"} habit: ${habit.title} (${log.date})`,
        result: { habit: { id: habit.id, title: habit.title }, log },
      };
    },
  },
  {
    name: "upsert_journal",
    kind: "write",
    description: "Create or update the journal entry for a date (defaults to today). Omitted fields keep their previous values.",
    parameters: {
      type: "object",
      properties: {
        date: { type: "string", description: "Date in YYYY-MM-DD format (defaults to today)." },
        content: { type: "string", description: "Journal reflection text." },
        mood: { type: "string", nullable: true, description: "Optional mood label (e.g., happy, calm, focused) or null." },
      },
    },
    pendingLabel: (args) => {
      const d = stringArg(args, "date") || todayLocal();
      return `Saving journal for ${d}…`;
    },
    execute: async (args) => {
      const date =
        typeof args.date === "string" && args.date.trim() ? dateSchema.parse(args.date.trim()) : todayLocal();
      const patchInput = normalizeArgs(args, ["mood"], ["content", "mood"]);
      const patch = saveJournalSchema.parse(patchInput);
      const entry = await saveJournalEntry(date, patch);
      return {
        summary: `Saved journal for ${entry.date}`,
        result: entry,
      };
    },
  },
  {
    name: "add_inbox_item",
    kind: "write",
    description: "Drop a quick thought or idea into the LifeOS Quick Capture Inbox.",
    parameters: {
      type: "object",
      properties: {
        content: { type: "string", description: "The quick thought or note text to capture." },
        source: { type: "string", enum: INBOX_SOURCES, description: "Capture source (default: text)." },
      },
      required: ["content"],
    },
    pendingLabel: () => "Adding to inbox…",
    execute: async (args) => {
      const cleaned = normalizeArgs(args, [], ["content", "source"]);
      const parsed = createInboxItemSchema.parse(cleaned);
      const item = await createInboxItem(parsed);
      const preview = item.content.length > 48 ? `${item.content.slice(0, 48)}…` : item.content;
      return {
        summary: `Captured to inbox: ${preview}`,
        result: item,
      };
    },
  },
  {
    name: "list_inbox",
    kind: "read",
    description: "List quick-capture inbox items (unprocessed by default).",
    parameters: {
      type: "object",
      properties: {
        includeProcessed: {
          type: "boolean",
          description: "If true, include already processed inbox items as well (default: false).",
        },
      },
    },
    pendingLabel: () => "Listing inbox…",
    execute: async (args) => {
      const { includeProcessed = false } = z.object({ includeProcessed: z.boolean().optional() }).parse(args);
      const items = await listInboxItems({
        processed: includeProcessed ? undefined : false,
        limit: MAX_TOOL_LIST_ROWS,
      });
      return {
        summary: `Listed ${plural(items.length, "inbox item")}`,
        result: items,
      };
    },
  },
  {
    name: "get_focus_stats",
    kind: "read",
    description: "Get focus timer statistics: today's focus minutes, 7-day focus minutes, all-time totals, and top focused tasks.",
    parameters: {
      type: "object",
      properties: {
        date: { type: "string", description: "Local date in YYYY-MM-DD format (defaults to today)." },
      },
    },
    pendingLabel: () => "Loading focus stats…",
    execute: async (args) => {
      const { date } = z.object({ date: dateSchema.optional() }).parse(args);
      const stats = await getFocusStats(date ?? todayLocal());
      return {
        summary: `Focus stats: ${stats.todayMinutes}m today (${stats.weekMinutes}m past 7 days)`,
        result: stats,
      };
    },
  },
];

const TOOL_MAP = new Map<string, ChatToolDefinition>(CHAT_TOOLS.map((tool) => [tool.name, tool]));

export function getChatTool(name: string): ChatToolDefinition | undefined {
  return TOOL_MAP.get(name);
}

/** Runs a named workspace tool safely, capturing validation/domain errors cleanly for the model and UI. */
export async function runChatTool(id: string, name: string, rawArgs: Record<string, unknown>): Promise<StoredToolCall> {
  const tool = TOOL_MAP.get(name);
  if (!tool) {
    return {
      id,
      name,
      args: rawArgs,
      ok: false,
      kind: "read",
      summary: `Unknown tool: ${name}`,
      error: `Tool "${name}" does not exist.`,
    };
  }

  try {
    const { summary, result } = await tool.execute(rawArgs);
    return {
      id,
      name,
      args: rawArgs,
      ok: true,
      kind: tool.kind,
      summary,
      result,
    };
  } catch (error) {
    const message =
      error instanceof z.ZodError
        ? z.prettifyError(error)
        : brokenConstraint(error) === "foreign key"
          ? "A linked item does not exist"
          : error instanceof Error
            ? error.message
            : "Tool execution failed";
    return {
      id,
      name,
      args: rawArgs,
      ok: false,
      kind: tool.kind,
      summary: `${name} failed`,
      error: message,
    };
  }
}
