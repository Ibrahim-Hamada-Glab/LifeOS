import type { ExternalMetadata, SyncedSnapshot } from "@/services/validation";
import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text, unique, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";

export const TASK_STATUSES = ["todo", "in_progress", "done"] as const;
export const TASK_PRIORITIES = ["low", "medium", "high"] as const;
export const TASK_RECURRENCE_RULES = ["none", "daily", "weekly", "monthly"] as const;
export const FOCUS_MODES = ["focus", "break"] as const;
export const INBOX_SOURCES = ["text", "voice"] as const;
export const PROJECT_STATUSES = ["active", "on_hold", "completed", "archived"] as const;
export const CHAT_ROLES = ["user", "assistant", "system", "tool"] as const;
/** "stopping" means the user asked a running reply to stop. Messages that were never streamed are complete. */
export const CHAT_MESSAGE_STATUSES = ["streaming", "stopping", "complete", "stopped", "failed"] as const;

export const DEFAULT_COLOR = "#6366F1";

const id = () =>
  text()
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());

/** ISO 8601 UTC timestamp, set on insert. Services set updatedAt on every write. */
const timestamp = () =>
  text()
    .notNull()
    .$defaultFn(() => new Date().toISOString());

/** Tag names, stored as a JSON array in the tagsJson column. */
const tagNames = () => text("tagsJson", { mode: "json" }).$type<string[]>().notNull().default([]);

/** The tenant of the person who runs this LifeOS. Every other tenant is a guest. */
export const OWNER_TENANT = "owner";

/** Whose data a row is. Guests are temporary: src/services/guests.ts deletes them with all their rows. */
export const tenants = sqliteTable(
  "tenants",
  {
    id: id(),
    /** Limits how many guests one address can create. The address itself is not stored. */
    ipHash: text(),
    createdAt: timestamp(),
    lastSeenAt: timestamp(),
    /** Set when a guest's tab closes, and cleared when it turns out to be a refresh. */
    closedAt: text(),
  },
  (t) => [index("tenants_ipHash_idx").on(t.ipHash)],
);

/** The database default only serves rows from before guests existed. Services always set the tenant. */
const tenantId = () =>
  text()
    .notNull()
    .default(OWNER_TENANT)
    .references(() => tenants.id, { onDelete: "cascade" });

export const projects = sqliteTable(
  "projects",
  {
    id: id(),
    tenantId: tenantId(),
    title: text().notNull(),
    description: text().notNull().default(""),
    color: text().notNull().default(DEFAULT_COLOR),
    status: text({ enum: PROJECT_STATUSES }).notNull().default("active"),
    targetDate: text(),
    createdAt: timestamp(),
  },
  (t) => [index("projects_tenantId_createdAt_idx").on(t.tenantId, t.createdAt)],
);

export const pages = sqliteTable(
  "pages",
  {
    id: id(),
    tenantId: tenantId(),
    parentId: text().references((): AnySQLiteColumn => pages.id, { onDelete: "set null" }),
    title: text().notNull(),
    icon: text(),
    content: text().notNull().default(""),
    tags: tagNames(),
    projectId: text().references(() => projects.id, { onDelete: "set null" }),
    isFavorite: integer({ mode: "boolean" }).notNull().default(false),
    createdAt: timestamp(),
    updatedAt: timestamp(),
  },
  (t) => [
    index("pages_parentId_idx").on(t.parentId),
    index("pages_projectId_idx").on(t.projectId),
    index("pages_tenantId_isFavorite_updatedAt_idx").on(t.tenantId, t.isFavorite, t.updatedAt),
  ],
);

export const tasks = sqliteTable(
  "tasks",
  {
    id: id(),
    tenantId: tenantId(),
    title: text().notNull(),
    description: text().notNull().default(""),
    status: text({ enum: TASK_STATUSES }).notNull().default("todo"),
    priority: text({ enum: TASK_PRIORITIES }).notNull().default("medium"),
    dueDate: text(),
    tags: tagNames(),
    projectId: text().references(() => projects.id, { onDelete: "set null" }),
    order: integer().notNull().default(0),
    recurrenceRule: text({ enum: TASK_RECURRENCE_RULES }).notNull().default("none"),
    recurrenceInterval: integer().notNull().default(1),
    totalFocusMinutes: integer().notNull().default(0),
    /** When the task was last finished. Null while it is open. */
    completedAt: text(),
    createdAt: timestamp(),
    updatedAt: timestamp(),
  },
  (t) => [
    index("tasks_projectId_idx").on(t.projectId),
    index("tasks_tenantId_dueDate_idx").on(t.tenantId, t.dueDate),
    index("tasks_tenantId_completedAt_idx").on(t.tenantId, t.completedAt),
    index("tasks_tenantId_order_createdAt_idx").on(t.tenantId, t.order, t.createdAt),
  ],
);

export const habits = sqliteTable(
  "habits",
  {
    id: id(),
    tenantId: tenantId(),
    title: text().notNull(),
    icon: text(),
    color: text().notNull().default(DEFAULT_COLOR),
    createdAt: timestamp(),
  },
  (t) => [index("habits_tenantId_createdAt_idx").on(t.tenantId, t.createdAt)],
);

export const habitLogs = sqliteTable(
  "habitLogs",
  {
    id: id(),
    tenantId: tenantId(),
    habitId: text()
      .notNull()
      .references(() => habits.id, { onDelete: "cascade" }),
    date: text().notNull(),
    completed: integer({ mode: "boolean" }).notNull().default(true),
  },
  (t) => [unique("habitLogs_habitId_date_unq").on(t.habitId, t.date), index("habitLogs_tenantId_date_idx").on(t.tenantId, t.date)],
);

export const journalEntries = sqliteTable(
  "journalEntries",
  {
    id: id(),
    tenantId: tenantId(),
    date: text().notNull(),
    content: text().notNull().default(""),
    mood: text(),
    updatedAt: timestamp(),
  },
  (t) => [unique("journalEntries_tenantId_date_unq").on(t.tenantId, t.date)],
);

export const tags = sqliteTable(
  "tags",
  {
    id: id(),
    tenantId: tenantId(),
    name: text().notNull(),
    color: text().notNull().default(DEFAULT_COLOR),
  },
  (t) => [unique("tags_tenantId_name_unq").on(t.tenantId, t.name)],
);

export const chatSessions = sqliteTable("chatSessions", {
  id: id(),
  title: text().notNull(),
  createdAt: timestamp(),
  updatedAt: timestamp(),
});

export const chatMessages = sqliteTable(
  "chatMessages",
  {
    id: id(),
    sessionId: text()
      .notNull()
      .references(() => chatSessions.id, { onDelete: "cascade" }),
    role: text({ enum: CHAT_ROLES }).notNull(),
    content: text().notNull().default(""),
    toolCalls: text("toolCallsJson", { mode: "json" }).$type<unknown[]>(),
    status: text({ enum: CHAT_MESSAGE_STATUSES }).notNull().default("complete"),
    /** Last sign of life of a running reply. Without a recent one, the server stopped mid-reply. */
    heartbeatAt: text(),
    /** Why a failed reply failed. */
    error: text(),
    createdAt: timestamp(),
  },
  (t) => [index("chatMessages_sessionId_idx").on(t.sessionId, t.createdAt)],
);

export const settings = sqliteTable(
  "settings",
  {
    tenantId: tenantId(),
    key: text().notNull(),
    value: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.key] })],
);

export const focusSessions = sqliteTable(
  "focusSessions",
  {
    id: id(),
    tenantId: tenantId(),
    taskId: text().references(() => tasks.id, { onDelete: "set null" }),
    durationMinutes: integer().notNull(),
    mode: text({ enum: FOCUS_MODES }).notNull().default("focus"),
    startedAt: text().notNull(),
    completedAt: timestamp(),
  },
  (t) => [
    index("focusSessions_tenantId_completedAt_idx").on(t.tenantId, t.completedAt),
    index("focusSessions_taskId_idx").on(t.taskId),
  ],
);

export const inboxItems = sqliteTable(
  "inboxItems",
  {
    id: id(),
    tenantId: tenantId(),
    content: text().notNull(),
    source: text({ enum: INBOX_SOURCES }).notNull().default("text"),
    processed: integer({ mode: "boolean" }).notNull().default(false),
    createdAt: timestamp(),
  },
  (t) => [index("inboxItems_tenantId_processed_createdAt_idx").on(t.tenantId, t.processed, t.createdAt)],
);

/**
 * Interactive HTML lessons. The HTML is only stored and returned, never run or rendered on the server.
 * They have no tenant, because only the owner can use them.
 */
export const lessons = sqliteTable("lessons", {
  slug: text().primaryKey(),
  title: text().notNull(),
  createdAt: timestamp(),
  updatedAt: timestamp(),
  // Last, because SQLite reads through a long value to reach the columns after it.
  html: text().notNull(),
});

export const CALENDAR_PROVIDERS = ["outlook_ics"] as const;

/**
 * A local copy of meetings from a connected calendar, rebuilt by every sync, so backups leave it out.
 * No tenant, because only the owner can connect a calendar.
 */
export const calendarEvents = sqliteTable(
  "calendarEvents",
  {
    id: id(),
    provider: text({ enum: CALENDAR_PROVIDERS }).notNull(),
    /** The feed's UID, plus the occurrence for a repeating meeting. */
    externalId: text().notNull(),
    title: text().notNull(),
    /** UTC instant, or YYYY-MM-DD for an all-day event. */
    startsAt: text().notNull(),
    /** Like startsAt. For an all-day event it is the first day after it. */
    endsAt: text().notNull(),
    isAllDay: integer({ mode: "boolean" }).notNull().default(false),
    location: text(),
    joinUrl: text(),
    organizer: text(),
    linkedPageId: text().references(() => pages.id, { onDelete: "set null" }),
    syncedAt: text().notNull(),
  },
  (t) => [
    unique("calendarEvents_provider_externalId_unq").on(t.provider, t.externalId),
    index("calendarEvents_startsAt_idx").on(t.startsAt),
    index("calendarEvents_linkedPageId_idx").on(t.linkedPageId),
  ],
);

export const LINK_PROVIDERS = ["azure_devops", "outlook", "teams"] as const;
export const LINK_EXTERNAL_TYPES = ["work_item", "email", "message"] as const;

/**
 * Ties a task, note or inbox item to the outside record it came from, so that receiving it again adds no copy.
 * Exactly one of the three ids is set, and deleting that row deletes the link.
 * No tenant, because only the owner can connect an integration.
 */
export const externalLinks = sqliteTable(
  "externalLinks",
  {
    id: id(),
    provider: text({ enum: LINK_PROVIDERS }).notNull(),
    externalType: text({ enum: LINK_EXTERNAL_TYPES }).notNull(),
    /** For Azure DevOps, the organization and the work item number, such as "contoso/42". */
    externalId: text().notNull(),
    /** Null when a captured email or message came without a link. */
    externalUrl: text(),
    /** The work item's state. Empty for captured emails and messages. */
    externalState: text().notNull(),
    taskId: text().references(() => tasks.id, { onDelete: "cascade" }),
    inboxItemId: text().references(() => inboxItems.id, { onDelete: "cascade" }),
    pageId: text().references(() => pages.id, { onDelete: "cascade" }),
    /**
     * Only for synced work items: what the last sync saw.
     * A task field that still equals it was not edited here, so a sync may change it.
     */
    syncedSnapshot: text({ mode: "json" }).$type<SyncedSnapshot>(),
    /** Optional work item details (type, sprint, tags, state color/category, rev, finishedAt). */
    externalMetadata: text({ mode: "json" }).$type<ExternalMetadata>(),
    lastSyncedAt: text().notNull(),
  },
  (t) => [
    unique("externalLinks_provider_externalType_externalId_unq").on(t.provider, t.externalType, t.externalId),
    index("externalLinks_taskId_idx").on(t.taskId),
    index("externalLinks_inboxItemId_idx").on(t.inboxItemId),
    index("externalLinks_pageId_idx").on(t.pageId),
    check(
      "externalLinks_one_target_chk",
      sql`(${t.taskId} IS NOT NULL) + (${t.inboxItemId} IS NOT NULL) + (${t.pageId} IS NOT NULL) = 1`,
    ),
  ],
);

/**
 * A local copy of Azure DevOps pull requests waiting on the owner's review, rebuilt by every sync,
 * so backups leave it out. No tenant, because only the owner can connect Azure DevOps.
 */
export const pullRequests = sqliteTable(
  "pullRequests",
  {
    id: id(),
    /** Organization, repository id and pull request number, such as "contoso/repo-id/42". */
    externalId: text().notNull(),
    number: integer().notNull(),
    title: text().notNull(),
    repository: text().notNull(),
    author: text().notNull(),
    url: text().notNull(),
    createdAt: text().notNull(),
    syncedAt: text().notNull(),
  },
  (t) => [
    unique("pullRequests_externalId_unq").on(t.externalId),
    index("pullRequests_createdAt_idx").on(t.createdAt),
  ],
);
