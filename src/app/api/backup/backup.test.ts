import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { beforeAll, expect, it } from "vitest";
import { getDb } from "@/db/client";
import { chatMessages, chatSessions, settings } from "@/db/schema";
import { listHabits, setHabitLog } from "@/services/habits";
import { saveJournalEntry } from "@/services/journal";
import { createPage, listPages, updatePage } from "@/services/pages";
import { getSettings, updateSettings } from "@/services/settings";
import { createTag } from "@/services/tags";
import { createTask, listTasks } from "@/services/tasks";
import { backupSchema, clearAllData, exportBackup, importBackup, upgradeBackup, type Backup } from "./backup";
import { DELETE, GET, POST } from "./route";

const context = { params: Promise.resolve({}) };
const URL_ = "http://localhost/api/backup";
const post = (body: unknown) =>
  POST(
    new Request(URL_, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    context,
  );
const exported = () => backupSchema.parse(JSON.parse(JSON.stringify(exportBackup())));

beforeAll(() => {
  process.env.LIFEOS_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "lifeos-backup-")), "test.db");
  // The child is stored before its parent, so a restore must not depend on row order.
  const child = createPage({ title: "Child", tags: ["a"] });
  updatePage(child.id, { parentId: createPage({ title: "Parent" }).id });
  setHabitLog({ habitId: listHabits()[0].id, date: "2026-01-02", completed: true });
  saveJournalEntry("2026-01-02", { content: "Hi" });
  createTag({ name: "a" });
  updateSettings({ theme: "light" });
  const session = getDb().insert(chatSessions).values({ title: "Chat" }).returning().get();
  getDb()
    .insert(chatMessages)
    .values({ sessionId: session.id, role: "assistant", toolCalls: [{ name: "x" }] })
    .run();
});

const saveAiSettings = (value: string) =>
  getDb()
    .insert(settings)
    .values(["aiApiKey", "aiBaseUrl"].map((key) => ({ key, value: JSON.stringify(value) })))
    .run();
const aiSettings = () =>
  getDb()
    .select()
    .from(settings)
    .all()
    .filter((row) => row.key.startsWith("ai"))
    .map((row) => JSON.parse(row.value));

it("restores an identical copy after a clear, over HTTP", async () => {
  const before = await (await GET(new Request(URL_), context)).json();
  expect((await DELETE(new Request(URL_, { method: "DELETE" }), context)).status).toBe(200);
  expect(listPages()).toEqual([]);
  expect((await post(before)).status).toBe(200);
  expect(exported().data).toEqual(before.data);
  expect(getSettings().theme).toBe("light");
});

it("restores more rows than fit in one insert", () => {
  const backup = exported();
  const task = backup.data.tasks[0];
  backup.data.tasks = Array.from({ length: 1201 }, (_, i) => ({ ...task, id: `task-${i}` }));
  importBackup(backup);
  expect(listTasks()).toHaveLength(1201);
});

it("clears settings and AI keys but keeps the marker that stops starter data from returning", () => {
  const backup = exported();
  saveAiSettings("secret");
  clearAllData();
  expect(getSettings().theme).toBe("dark");
  expect(getDb().select().from(settings).all().map((row) => row.key)).toEqual(["seededAt"]);
  importBackup(backup);
});

it("never exports AI settings, and keeps the local ones on import", () => {
  saveAiSettings("local");
  const backup = exported();
  expect(JSON.stringify(backup)).not.toContain("aiApiKey");
  backup.data.settings.push({ key: "aiApiKey", value: '"from file"' });
  importBackup(backup);
  expect(aiSettings()).toEqual(["local", "local"]);
});

it("runs newer migrations on an older backup", () => {
  const [first, ...rest] = readMigrationFiles({ migrationsFolder: "drizzle" });
  // Pretend the first version called the mood column "feeling" and a later one renamed it.
  const migrations = [
    { sql: first.sql.map((statement) => statement.replace("`mood`", "`feeling`")) },
    ...rest,
    { sql: ["ALTER TABLE journalEntries RENAME COLUMN feeling TO mood"] },
  ];
  const backup = exported();
  const { mood: _mood, ...entry } = backup.data.journalEntries[0];
  backup.schemaVersion = 1;
  backup.data.journalEntries = [{ ...entry, feeling: "calm" }];
  expect(upgradeBackup(backup, migrations).journalEntries).toEqual([{ ...entry, mood: "calm" }]);
});

it("loads child rows before their parents after a migration that rebuilt a table", () => {
  // Drizzle ends every table rebuild with this pragma.
  const migrations = [...readMigrationFiles({ migrationsFolder: "drizzle" }), { sql: ["PRAGMA foreign_keys=ON;"] }];
  const backup = { ...exported(), schemaVersion: migrations.length };
  expect(upgradeBackup(backup, migrations).chatMessages).toHaveLength(1);
});

it("labels an export with the version of the open database, not of the files on disk", () => {
  const { schemaVersion } = exported();
  getDb().run(sql`INSERT INTO __drizzle_migrations (hash, created_at) VALUES ('test', 0)`);
  expect(exported().schemaVersion).toBe(schemaVersion + 1);
  getDb().run(sql`DELETE FROM __drizzle_migrations WHERE hash = 'test'`);
});

it.each([
  ["table", "CREATE TABLE goals (id TEXT PRIMARY KEY)", "DROP TABLE goals"],
  ["column", "ALTER TABLE tasks ADD COLUMN effort TEXT", "ALTER TABLE tasks DROP COLUMN effort"],
])("refuses to export, import or clear when an update added a %s this app does not know", async (_kind, add, remove) => {
  const before = exported();
  getDb().run(sql.raw(add));
  const responses = [
    await GET(new Request(URL_), context),
    await post(before),
    await DELETE(new Request(URL_, { method: "DELETE" }), context),
  ];
  getDb().run(sql.raw(remove));
  expect(responses.map((response) => response.status)).toEqual([400, 400, 400]);
  for (const response of responses) expect((await response.json()).error).toMatch(/Restart it/);
  expect(exported().data).toEqual(before.data);
});

it("keeps the current data when an import is rejected", async () => {
  createTask({ title: "Keep me" });
  const before = exported();
  const reject = async (change: (backup: Backup) => void, message: RegExp) => {
    const bad = structuredClone(before);
    change(bad);
    const response = await post(bad);
    expect((await response.json()).error).toMatch(message);
    expect(response.status).toBe(400);
    expect(exported().data).toEqual(before.data);
  };
  await reject(({ data }) => (data.pages[0].parentId = "missing"), /linked item/);
  await reject(({ data }) => (data.tasks[0].status = "unknown"), /status/);
  await reject(({ data }) => (data.tasks[0].dueDate = "tomorrow"), /dueDate/);
  await reject(({ data }) => (data.tasks[0].title = null), /invalid rows/);
  await reject(({ data }) => data.tasks.push(data.tasks[0]), /invalid rows/);
  await reject(({ data }) => (data.pages[0]['x") --'] = 1), /unknown column/);
  await reject(({ data }) => (data.surprise = []), /unknown table/);
  await reject(({ data }) => delete data.habits, /missing a table: habits/);
  await reject(({ data }) => data.settings.push({ key: "direction", value: '"sideways"' }), /direction/);
  await reject((backup) => (backup.schemaVersion = 99), /newer version/);
  expect((await post({ hello: "world" })).status).toBe(400);
});
