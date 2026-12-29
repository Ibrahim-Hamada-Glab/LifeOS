import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { getDb } from "@/db/client";
import { chatMessages, chatSessions, settings } from "@/db/schema";
import { runAsTenant } from "@/lib/tenant";
import { createFocusSession } from "@/services/focus";
import { listHabits, setHabitLog } from "@/services/habits";
import { createInboxItem } from "@/services/inbox";
import { createLesson, getLesson, listLessons } from "@/services/lessons";
import { saveJournalEntry } from "@/services/journal";
import { createPage, listPages, updatePage } from "@/services/pages";
import { getSettings, updateSettings } from "@/services/settings";
import { createTag } from "@/services/tags";
import { createTask, listTasks } from "@/services/tasks";
import { backupSchema, chunkRowsForInsert, clearAllData, exportBackup, importBackup, upgradeBackup, type Backup } from "./backup";
import { DELETE, GET, POST } from "./route";

/** Stands in for the cookies of a real request, which only exist inside Next.js. Here nobody is logged in. */
vi.mock("next/headers.js", () => ({ cookies: async () => ({ get: () => undefined }) }));

const context = { params: Promise.resolve({}) };
const URL_ = "http://localhost/api/backup";
const post = (body: unknown) =>
  POST(
    new Request(URL_, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    context,
  );
const postGzip = (body: Uint8Array, headers: Record<string, string> = {}) =>
  POST(
    new Request(URL_, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Content-Encoding": "gzip", ...headers },
      body: new Blob([body as BlobPart]),
    }),
    context,
  );
const exported = async () => backupSchema.parse(JSON.parse(JSON.stringify(await exportBackup())));

afterEach(() => vi.unstubAllEnvs());

beforeAll(async () => {
  process.env.LIFEOS_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "lifeos-backup-")), "test.db");
  // The child is stored before its parent, so a restore must not depend on row order.
  const child = await createPage({ title: "Child", tags: ["a"] });
  await updatePage(child.id, { parentId: (await createPage({ title: "Parent" })).id });
  await setHabitLog({ habitId: (await listHabits())[0].id, date: "2026-01-02", completed: true });
  await saveJournalEntry("2026-01-02", { content: "Hi" });
  await createTag({ name: "a" });
  const recurring = await createTask({ title: "Backup recurring", recurrenceRule: "weekly", recurrenceInterval: 2 });
  await createFocusSession({
    taskId: recurring.id,
    durationMinutes: 25,
    mode: "focus",
    startedAt: "2026-01-02T09:00:00.000Z",
    completedAt: "2026-01-02T09:25:00.000Z",
  });
  await createInboxItem({ content: "Backup thought", source: "voice" });
  await createLesson({ slug: "backup-lesson", title: "Backup lesson", html: "<p>Hi</p>" });
  await updateSettings({ theme: "light" });
  const session = await (await getDb()).insert(chatSessions).values({ title: "Chat" }).returning().get();
  await (await getDb())
    .insert(chatMessages)
    .values({ sessionId: session.id, role: "assistant", toolCalls: [{ name: "x" }] })
    .run();
});

const saveAiSettings = async (value: string) =>
  (await getDb())
    .insert(settings)
    .values(["aiApiKey", "aiBaseUrl"].map((key) => ({ key, value: JSON.stringify(value) })))
    .run();
const aiSettings = async () =>
  (await (await getDb()).select().from(settings).all())
    .filter((row) => row.key.startsWith("ai"))
    .map((row) => JSON.parse(row.value));

it("restores an identical copy after a clear, over HTTP", async () => {
  const response = await GET(new Request(URL_), context);
  expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const before = await response.json();
  expect((await DELETE(new Request(URL_, { method: "DELETE" }), context)).status).toBe(200);
  expect(await listPages()).toEqual([]);
  expect((await post(before)).status).toBe(200);
  expect((await exported()).data).toEqual(before.data);
  expect((await getSettings()).theme).toBe("light");
});

it("restores more rows than fit in one insert", async () => {
  const original = await exported();
  const bulk = structuredClone(original);
  const task = bulk.data.tasks[0];
  bulk.data.tasks = Array.from({ length: 1201 }, (_, i) => ({ ...task, id: `task-${i}` }));
  bulk.data.focusSessions = bulk.data.focusSessions.map((session) => ({ ...session, taskId: null }));
  await importBackup(bulk);
  expect(await listTasks()).toHaveLength(1201);
  await importBackup(original);
});

it("clears settings and AI keys but keeps the marker that stops starter data from returning", async () => {
  const backup = await exported();
  await saveAiSettings("secret");
  await clearAllData();
  expect((await getSettings()).theme).toBe("dark");
  expect((await (await getDb()).select().from(settings).all()).map((row) => row.key)).toEqual(["seededAt"]);
  await importBackup(backup);
});

it("never exports AI settings, and keeps the local ones on import", async () => {
  await saveAiSettings("local");
  const backup = await exported();
  expect(JSON.stringify(backup)).not.toContain("aiApiKey");
  backup.data.settings.push({ key: "aiApiKey", value: '"from file"' });
  await importBackup(backup);
  expect(await aiSettings()).toEqual(["local", "local"]);
});

it("runs newer migrations on an older backup", async () => {
  const [first, ...rest] = readMigrationFiles({ migrationsFolder: "drizzle" });
  // Pretend the first version called the mood column "feeling" and a later one renamed it.
  const migrations = [
    { sql: first.sql.map((statement) => statement.replace("`mood`", "`feeling`")) },
    ...rest,
    { sql: ["ALTER TABLE journalEntries RENAME COLUMN feeling TO mood"] },
  ];
  const backup = await exported();
  const { mood: _mood, ...entry } = backup.data.journalEntries[0];
  backup.schemaVersion = 1;
  delete backup.data.focusSessions;
  delete backup.data.inboxItems;
  delete backup.data.lessons;
  delete backup.data.externalLinks;
  backup.data.tasks = backup.data.tasks.map(
    ({ recurrenceRule: _r, recurrenceInterval: _i, totalFocusMinutes: _f, completedAt: _c, ...task }) => task,
  );
  backup.data.journalEntries = [{ ...entry, feeling: "calm" }];
  // The first version did not track how a chat reply ended.
  backup.data.chatMessages = backup.data.chatMessages.map(
    ({ status: _status, heartbeatAt: _heartbeatAt, error: _error, ...message }) => message,
  );
  const upgraded = await upgradeBackup(backup, migrations);
  expect(upgraded.journalEntries).toEqual([{ ...entry, tenantId: "owner", mood: "calm" }]);
  expect(upgraded.chatMessages).toMatchObject([{ status: "complete", heartbeatAt: null, error: null }]);
  expect(upgraded.tasks[0]).toMatchObject({ recurrenceRule: "none", recurrenceInterval: 1, totalFocusMinutes: 0 });
  expect(upgraded.focusSessions).toEqual([]);
  expect(upgraded.inboxItems).toEqual([]);
  expect(upgraded.externalLinks).toEqual([]);
  expect(upgraded.lessons).toEqual([]);
});

it("refuses a lesson whose slug is not safe in a link", async () => {
  const backup = await exported();
  backup.data.lessons[0].slug = "../api/pages";
  expect((await post(backup)).status).toBe(400);
});

it("loads child rows before their parents after a migration that rebuilt a table", async () => {
  // Drizzle ends every table rebuild with this pragma.
  const migrations = [...readMigrationFiles({ migrationsFolder: "drizzle" }), { sql: ["PRAGMA foreign_keys=ON;"] }];
  const backup = { ...(await exported()), schemaVersion: migrations.length };
  expect((await upgradeBackup(backup, migrations)).chatMessages).toHaveLength(1);
});

it("labels an export with the version of the open database, not of the files on disk", async () => {
  const { schemaVersion } = await exported();
  await (await getDb()).run(sql`INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('test', 0)`);
  expect((await exported()).schemaVersion).toBe(schemaVersion + 1);
  await (await getDb()).run(sql`DELETE FROM __drizzle_migrations WHERE hash = 'test'`);
});

it.each([
  ["table", "CREATE TABLE goals (id TEXT PRIMARY KEY)", "DROP TABLE goals"],
  ["column", "ALTER TABLE tasks ADD COLUMN effort TEXT", "ALTER TABLE tasks DROP COLUMN effort"],
])("refuses to export, import or clear when an update added a %s this app does not know", async (_kind, add, remove) => {
  const before = await exported();
  await (await getDb()).run(sql.raw(add));
  const responses = [
    await GET(new Request(URL_), context),
    await post(before),
    await DELETE(new Request(URL_, { method: "DELETE" }), context),
  ];
  await (await getDb()).run(sql.raw(remove));
  expect(responses.map((response) => response.status)).toEqual([400, 400, 400]);
  for (const response of responses) expect((await response.json()).error).toMatch(/Restart it/);
  expect((await exported()).data).toEqual(before.data);
});

it("keeps the current data when an import is rejected", async () => {
  await createTask({ title: "Keep me" });
  const before = await exported();
  const reject = async (change: (backup: Backup) => void, message: RegExp) => {
    const bad = structuredClone(before);
    change(bad);
    const response = await post(bad);
    expect((await response.json()).error).toMatch(message);
    expect(response.status).toBe(400);
    expect((await exported()).data).toEqual(before.data);
  };
  await reject(({ data }) => (data.pages[0].parentId = "missing"), /linked item/);
  await reject(({ data }) => (data.tasks[0].status = "unknown"), /status/);
  await reject(({ data }) => (data.tasks[0].dueDate = "tomorrow"), /dueDate/);
  await reject(({ data }) => (data.tasks[0].title = null), /invalid rows/);
  await reject(({ data }) => data.tasks.push(data.tasks[0]), /invalid rows/);
  await reject(({ data }) => (data.pages[0]['x") --'] = 1), /unknown column/);
  await reject(({ data }) => (data.surprise = []), /unknown table/);
  await reject(({ data }) => delete data.habits, /missing a table: habits/);
  await reject(({ data }) => data.settings.push({ key: "language", value: '"klingon"' }), /language/);
  await reject((backup) => (backup.schemaVersion = 99), /newer version/);
  expect((await post({ hello: "world" })).status).toBe(400);

  const legacyDirection = structuredClone(before);
  legacyDirection.data.settings.push({ key: "direction", value: '"sideways"' });
  expect((await post(legacyDirection)).status).toBe(200);
  expect(await getSettings()).toMatchObject({ language: "en" });
});

it("chunks SQL inserts by UTF-8 byte length, not UTF-16 code units", () => {
  // Each Arabic letter is 1 UTF-16 code unit but 2 UTF-8 bytes (~120 bytes per row).
  const rows = [
    { slug: "ar-1", html: "م".repeat(50) },
    { slug: "ar-2", html: "م".repeat(50) },
  ];
  const chunks = chunkRowsForInsert(rows, 150);
  expect(chunks).toHaveLength(2);
  expect(chunks.map((chunk) => chunk.map((row) => row.slug))).toEqual([["ar-1"], ["ar-2"]]);
});

it("restores large gzipped backups atomically, migrates versions, and enforces auth and validation", async () => {
  const original = await exported();
  const baseLesson = original.data.lessons[0];
  const largeBackup = structuredClone(original);
  largeBackup.data.lessons = [
    { ...baseLesson, slug: "gzip-a", title: "Gzip A", html: `<p>${"مرحبا ".repeat(70_000)}</p>` },
    { ...baseLesson, slug: "gzip-b", title: "Gzip B", html: `<p>${"lesson ".repeat(65_000)}</p>` },
    { ...baseLesson, slug: "gzip-c", title: "Gzip C", html: `<p>${"interactive ".repeat(40_000)}</p>` },
  ];

  const payload = gzipSync(Buffer.from(JSON.stringify(largeBackup), "utf8"));
  expect(payload.byteLength).toBeLessThan(100_000);

  // Auth, content-type, and encoding checks run before mutating anything.
  expect((await runAsTenant("guest-1", () => postGzip(payload))).status).toBe(403);
  vi.stubEnv("APP_PASSWORD", "correct horse");
  expect((await postGzip(payload)).status).toBe(401);
  vi.unstubAllEnvs();
  expect((await postGzip(payload, { "Content-Type": "text/plain" })).status).toBe(415);
  expect((await postGzip(payload, { "Content-Encoding": "br" })).status).toBe(400);
  const notGzip = await postGzip(new Uint8Array([1, 2, 3]));
  expect(notGzip.status).toBe(400);
  expect((await notGzip.json()).code).toBe("backupInvalid");
  const bomb = gzipSync(Buffer.alloc(51 * 1024 * 1024));
  const bombResponse = await postGzip(bomb);
  expect(bombResponse.status).toBe(400);
  expect((await bombResponse.json()).code).toBe("backupTooLarge");

  // Next.js cuts off a body above its limit.
  const cutOff = await postGzip(payload.subarray(0, 1000));
  expect(cutOff.status).toBe(400);
  expect((await cutOff.json()).code).toBe("backupTooLarge");

  // Newer schemaVersion on a gzipped backup still returns backupNewer and keeps existing data intact.
  const newer = { ...largeBackup, schemaVersion: 99 };
  const newerResponse = await postGzip(gzipSync(Buffer.from(JSON.stringify(newer), "utf8")));
  expect(newerResponse.status).toBe(400);
  expect((await newerResponse.json()).code).toBe("backupNewer");
  expect((await listLessons()).map((lesson) => lesson.slug)).toEqual(["backup-lesson"]);

  // Valid gzipped backup restores atomically and streams back cleanly via GET.
  expect((await postGzip(payload)).status).toBe(200);
  expect((await listLessons()).map((lesson) => lesson.slug)).toEqual(["gzip-a", "gzip-b", "gzip-c"]);
  expect((await getLesson("gzip-a")).html).toBe(largeBackup.data.lessons[0].html);

  const streamed = await (await GET(new Request(URL_), context)).json();
  expect(streamed.data.lessons).toHaveLength(3);

  await importBackup(original);
});
