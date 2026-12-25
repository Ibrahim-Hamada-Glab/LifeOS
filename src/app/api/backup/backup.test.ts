import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, expect, it } from "vitest";
import { getDb } from "@/db/client";
import { chatMessages, chatSessions, settings } from "@/db/schema";
import { listHabits, setHabitLog } from "@/services/habits";
import { saveJournalEntry } from "@/services/journal";
import { createPage, listPages, updatePage } from "@/services/pages";
import { getSettings, updateSettings } from "@/services/settings";
import { createTag } from "@/services/tags";
import { createTask, listTasks } from "@/services/tasks";
import { backupSchema, clearAllData, exportBackup, importBackup } from "./backup";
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

it("restores an identical copy after a clear, over HTTP", async () => {
  const before = await (await GET(new Request(URL_), context)).json();
  expect((await DELETE(new Request(URL_, { method: "DELETE" }), context)).status).toBe(200);
  expect(listPages()).toEqual([]);
  expect((await post(before)).status).toBe(200);
  expect(exported().data).toEqual(before.data);
});

it("restores more rows than fit in one insert", () => {
  const backup = exported();
  const task = backup.data.tasks[0];
  backup.data.tasks = Array.from({ length: 1201 }, (_, i) => ({ ...task, id: `task-${i}` }));
  importBackup(backup);
  expect(listTasks()).toHaveLength(1201);
});

it("clears settings but keeps the marker that stops starter data from returning", () => {
  const backup = exported();
  clearAllData();
  expect(getSettings().theme).toBe("dark");
  expect(getDb().select().from(settings).all().map((row) => row.key)).toEqual(["seededAt"]);
  importBackup(backup);
});

it("keeps the current data when an import is rejected", async () => {
  createTask({ title: "Keep me" });
  const before = exported();
  const reject = async (change: (data: typeof before.data) => void) => {
    const bad = structuredClone(before);
    change(bad.data);
    expect((await post(bad)).status).toBe(400);
    expect(exported().data).toEqual(before.data);
  };
  await reject((data) => (data.pages[0].parentId = "missing"));
  await reject((data) => (data.tasks[0].status = "unknown"));
  await reject((data) => (data.tasks[0].dueDate = "tomorrow"));
  await reject((data) => (data.pages[0].surprise = 1));
  await reject((data) => data.settings.push({ key: "direction", value: '"sideways"' }));
  await reject((data) => delete (data as Record<string, unknown>).habits);
  expect((await post({ hello: "world" })).status).toBe(400);
});
