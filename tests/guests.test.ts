import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createClient } from "@libsql/client";
import { eq, getTableColumns, is } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { SQLiteTable } from "drizzle-orm/sqlite-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { clearAllData, exportBackup, importBackup } from "@/app/api/backup/backup";
import { listChatSessions } from "@/app/api/chat/_lib/sessions";
import { getPublicAiSettings } from "@/app/api/chat/_lib/settings";
import { runChatTool } from "@/app/api/chat/_lib/tools";
import { PATCH as patchTask } from "@/app/api/tasks/[id]/route";
import { POST as postPage } from "@/app/api/pages/route";
import { getDb } from "@/db/client";
import * as schema from "@/db/schema";
import { addDays } from "@/lib/date";
import {
  MAX_ACTIVE_GUESTS,
  MAX_GUESTS_PER_ADDRESS,
  MAX_GUEST_BODY_CHARS,
  MAX_GUEST_HABIT_LOGS,
  MAX_GUEST_ROWS,
} from "@/lib/limits";
import { runAsTenant } from "@/lib/tenant";
import { GuestEndedError, GuestLimitError, GuestNotAllowedError, NotFoundError } from "@/services/errors";
import { CLOSED_GRACE_MS, MAX_SILENCE_MS } from "@/services/guest-lifetime";
import { createGuest, deleteGuest, keepGuest, markGuestClosed, purgeEndedGuests } from "@/services/guests";
import { createFocusSession, getTodayFocusMinutes, listFocusSessions } from "@/services/focus";
import { createHabit, deleteHabit, getHabit, listHabitLogs, listHabits, setHabitLog, updateHabit } from "@/services/habits";
import {
  convertToNote,
  convertToTask,
  createInboxItem,
  deleteInboxItem,
  getInboxItem,
  listInboxItems,
  updateInboxItem,
} from "@/services/inbox";
import { deleteJournalEntry, getJournalEntry, listJournalEntries, saveJournalEntry } from "@/services/journal";
import { createPage, deletePage, getDefaultPage, getPage, listPages, updatePage } from "@/services/pages";
import { createProject, deleteProject, getProject, listProjects, updateProject } from "@/services/projects";
import { search } from "@/services/search";
import { getSettings, updateSettings } from "@/services/settings";
import { createTag, deleteTag, listTags, updateTag } from "@/services/tags";
import { createTask, deleteTask, getTask, listTasks, updateTask } from "@/services/tasks";
import { readImage, saveImage } from "@/services/uploads";
import { getProjectProgress, listProjectsWithProgress } from "../mcp/summary";

const { tenants } = schema;
const DATE = "2026-03-04";
const SECRET = "ownersecret";
/** Longer than any clock step between two lines of a test. */
const MARGIN_MS = 1000;

let address = 0;
const newGuest = () => createGuest(`address-${address++}`);
const ago = (milliseconds: number) => new Date(Date.now() - milliseconds - MARGIN_MS).toISOString();
const setTenant = async (id: string, values: Partial<typeof tenants.$inferInsert>) =>
  (await getDb()).update(tenants).set(values).where(eq(tenants.id, id)).run();

const TENANT_TABLES = Object.values<unknown>(schema)
  .filter((value): value is SQLiteTable => is(value, SQLiteTable))
  .flatMap((table) => {
    const { tenantId } = getTableColumns(table);
    return tenantId ? [{ table, tenantId }] : [];
  });

async function rowsOf(tenant: string) {
  const db = await getDb();
  const rows = [];
  for (const { table, tenantId } of TENANT_TABLES) rows.push(await db.select().from(table).where(eq(tenantId, tenant)).all());
  return rows;
}

async function createOwnerData() {
  const project = await createProject({ title: SECRET });
  const page = await createPage({ title: SECRET, content: SECRET, tags: ["private"], projectId: project.id });
  const task = await createTask({ title: SECRET, tags: ["private"], projectId: project.id });
  const habit = await createHabit({ title: SECRET });
  await setHabitLog({ habitId: habit.id, date: DATE, completed: true });
  await saveJournalEntry(DATE, { content: SECRET });
  const tag = await createTag({ name: "private" });
  const inboxItem = await createInboxItem({ content: SECRET, source: "text" });
  await createFocusSession({
    taskId: task.id,
    durationMinutes: 25,
    mode: "focus",
    startedAt: new Date(Date.now() - 25 * 60_000).toISOString(),
  });
  await updateSettings({ theme: "light" });
  return { project, page, task, habit, tag, inboxItem };
}

let owner: Awaited<ReturnType<typeof createOwnerData>>;
let guest: string;

beforeAll(async () => {
  process.env.LIFEOS_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "lifeos-guests-")), "test.db");
  owner = await createOwnerData();
});
beforeEach(async () => {
  guest = await newGuest();
  return () => deleteGuest(guest);
});
afterAll(async () => (await getDb()).$client.close());

const asGuest = <T>(work: () => T) => runAsTenant(guest, work);

/** Everything the current tenant can list. */
const readEverything = async () =>
  JSON.stringify([
    await listPages(),
    await listTasks(),
    await listProjects(),
    await listProjectsWithProgress(),
    await listHabits(),
    await listHabitLogs(),
    await listJournalEntries(),
    await listTags(),
    await listInboxItems(),
    await listFocusSessions(),
    await search(SECRET),
    await getDefaultPage("private"),
  ]);

describe("isolation", () => {
  it("starts with sample data and default settings, and shows nothing of the owner", async () => {
    const seen = await asGuest(readEverything);
    expect(seen).toContain("Weekend in Lisbon");
    expect(seen).not.toContain(SECRET);
    expect(seen).not.toContain('"owner"');
    expect((await asGuest(getSettings)).theme).toBe("dark");
  });

  it("cannot open, change or delete the owner's items", async () => {
    const before = await rowsOf(schema.OWNER_TENANT);
    const { project, page, task, habit, tag, inboxItem } = owner;
    const attempts: (() => Promise<unknown>)[] = [
      () => getProject(project.id),
      () => getProjectProgress(project.id),
      () => updateProject(project.id, { title: "x" }),
      () => deleteProject(project.id),
      () => getPage(page.id),
      () => updatePage(page.id, { title: "x" }),
      () => deletePage(page.id),
      () => getTask(task.id),
      () => updateTask(task.id, { title: "x" }),
      () => deleteTask(task.id),
      () => getHabit(habit.id),
      () => updateHabit(habit.id, { title: "x" }),
      () => deleteHabit(habit.id),
      () => getJournalEntry(DATE),
      () => deleteJournalEntry(DATE),
      () => updateTag(tag.id, { name: "x" }),
      () => updateTag(tag.id, { color: "#000000" }),
      () => deleteTag(tag.id),
      () => getInboxItem(inboxItem.id),
      () => updateInboxItem(inboxItem.id, { content: "x" }),
      () => deleteInboxItem(inboxItem.id),
      () => convertToTask(inboxItem.id),
      () => convertToNote(inboxItem.id),
    ];
    for (const attempt of attempts) await expect(asGuest(attempt)).rejects.toThrow(NotFoundError);
    expect(await asGuest(() => getTodayFocusMinutes())).toBe(0);
    expect(await rowsOf(schema.OWNER_TENANT)).toEqual(before);
  });

  it("cannot link to the owner's items", async () => {
    const before = await rowsOf(schema.OWNER_TENANT);
    const { project, page, task, habit } = owner;
    const ownPage = await asGuest(() => createPage({ title: "Mine" }));
    const ownTask = await asGuest(() => createTask({ title: "Mine" }));
    const attempts: (() => Promise<unknown>)[] = [
      () => createTask({ title: "x", projectId: project.id }),
      () => updateTask(ownTask.id, { projectId: project.id }),
      () => createPage({ title: "x", projectId: project.id }),
      () => createPage({ title: "x", parentId: page.id }),
      () => updatePage(ownPage.id, { projectId: project.id }),
      () => updatePage(ownPage.id, { parentId: page.id }),
      () => setHabitLog({ habitId: habit.id, date: DATE, completed: false }),
      () =>
        createFocusSession({
          taskId: task.id,
          durationMinutes: 15,
          mode: "focus",
          startedAt: new Date(Date.now() - 15 * 60_000).toISOString(),
        }),
    ];
    for (const attempt of attempts) await expect(asGuest(attempt)).rejects.toThrow("A linked item does not exist");
    expect(await rowsOf(schema.OWNER_TENANT)).toEqual(before);
  });

  it("keeps its own journal, tags and settings where names and dates match the owner's", async () => {
    const before = await rowsOf(schema.OWNER_TENANT);
    await asGuest(async () => {
      await saveJournalEntry(DATE, { content: "guest day" });
      const tag = await createTag({ name: "private" });
      const task = await createTask({ title: "Tagged", tags: ["private"] });
      await updateTag(tag.id, { name: "renamed" });
      expect((await getTask(task.id)).tags).toEqual(["renamed"]);
      await deleteTag(tag.id);
      expect((await getTask(task.id)).tags).toEqual([]);
      await updateSettings({ language: "ar" });
      expect(await getSettings()).toMatchObject({ theme: "dark", language: "ar" });
    });
    expect(await rowsOf(schema.OWNER_TENANT)).toEqual(before);
  });

  it("separates two guests, and keeps guests out of the owner's lists and AI tools", async () => {
    const other = await newGuest();
    const page = await asGuest(() => createPage({ title: "guestonly", content: "guestonly" }));
    await expect(runAsTenant(other, () => getPage(page.id))).rejects.toThrow(NotFoundError);
    expect(await runAsTenant(other, readEverything)).not.toContain("guestonly");

    const forOwner = [await readEverything()];
    for (const tool of ["get_today_summary", "list_notes", "list_projects", "get_journal"]) {
      const outcome = await runChatTool("call", tool, {});
      expect(outcome.ok).toBe(true);
      forOwner.push(JSON.stringify(outcome));
    }
    expect(forOwner.join()).not.toMatch(/guestonly|Lisbon/);
    await deleteGuest(other);
  });

  it("refuses the owner's features", async () => {
    const attempts: (() => Promise<unknown>)[] = [
      exportBackup,
      clearAllData,
      listChatSessions,
      getPublicAiSettings,
      () => saveImage(new Blob(["x"])),
      () => readImage("x.png"),
    ];
    for (const attempt of attempts) await expect(asGuest(attempt)).rejects.toThrow(GuestNotAllowedError);
  });

  it("opens the database only in the places that check the tenant", () => {
    const allowed = ["db/client.ts", "services/guests.ts", "services/scope.ts"];
    const users = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((file) => /(?<!\.test)\.tsx?$/.test(file) && /\bgetDb\(/.test(readFileSync(path.join("src", file), "utf8")))
      .map((file) => file.replaceAll("\\", "/"));
    expect(users.sort()).toEqual(allowed);
  });
});

describe("routes", () => {
  const send = (method: string, body: unknown) =>
    new Request("http://localhost/api", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  it("answers 404 for the owner's task", async () => {
    const context = { params: Promise.resolve({ id: owner.task.id }) };
    expect((await asGuest(() => patchTask(send("PATCH", { title: "x" }), context))).status).toBe(404);
  });

  it("limits the size of a guest's note, but not the owner's", async () => {
    const context = { params: Promise.resolve({}) };
    const big = { title: "Big", content: "x".repeat(MAX_GUEST_BODY_CHARS) };
    expect((await asGuest(() => postPage(send("POST", big), context))).status).toBe(400);
    expect((await postPage(send("POST", big), context)).status).toBe(201);
  });
});

describe("limits", () => {
  it("stops a guest at the row limit", async () => {
    await asGuest(async () => {
      for (let used = (await listProjects()).length; used < MAX_GUEST_ROWS; used++) await createProject({ title: "x" });
      await expect(createProject({ title: "x" })).rejects.toThrow("Guest users can add up to");
    });
  });

  it("rolls back all patched task fields when spawning a recurring copy hits the guest row limit", async () => {
    await asGuest(async () => {
      const recurring = await createTask({
        title: "Original title",
        dueDate: "2026-06-01",
        recurrenceRule: "daily",
      });
      for (let used = (await listTasks()).length; used < MAX_GUEST_ROWS; used++) {
        await createTask({ title: `Filler ${used}` });
      }
      // Concurrent completions at the guest limit must both fail and leave the task todo (never broken).
      const outcomes = await Promise.allSettled([
        updateTask(recurring.id, { title: "Mutated title", dueDate: "2026-06-10", status: "done" }),
        updateTask(recurring.id, { status: "done" }),
      ]);
      expect(outcomes.every((result) => result.status === "rejected")).toBe(true);
      expect(await getTask(recurring.id)).toMatchObject({
        title: "Original title",
        dueDate: "2026-06-01",
        status: "todo",
      });

      // A concurrent non-completing edit must not be clobbered when a failing completion rolls back.
      const [completion, rename] = await Promise.allSettled([
        updateTask(recurring.id, { status: "done" }),
        updateTask(recurring.id, { title: "Renamed safely" }),
      ]);
      expect(completion.status).toBe("rejected");
      expect(rename.status).toBe("fulfilled");
      expect(await getTask(recurring.id)).toMatchObject({
        title: "Renamed safely",
        status: "todo",
      });
    });
  });

  it("still lets a guest at the limit change existing journal entries and habit logs", async () => {
    await asGuest(async () => {
      for (let day = (await listJournalEntries()).length; day < MAX_GUEST_ROWS; day++) {
        await saveJournalEntry(addDays(DATE, day), { content: "x" });
      }
      await expect(saveJournalEntry("2030-01-01", { content: "x" })).rejects.toThrow("Guest users can add up to");
      expect((await saveJournalEntry(addDays(DATE, 1), { content: "changed" })).content).toBe("changed");

      const habitId = (await createHabit({ title: "x" })).id;
      const db = await getDb();
      const used = (await listHabitLogs()).length;
      await db.insert(schema.habitLogs).values(
        Array.from({ length: MAX_GUEST_HABIT_LOGS - used }, (_, day) => ({ tenantId: guest, habitId, date: addDays(DATE, day) })),
      );
      await expect(setHabitLog({ habitId, date: "2030-01-01", completed: true })).rejects.toThrow("Guest users can add");
      expect((await setHabitLog({ habitId, date: DATE, completed: false })).completed).toBe(false);
    });
  });

  it("holds when requests arrive together", async () => {
    await asGuest(async () => {
      const attempts = Array.from({ length: MAX_GUEST_ROWS + 5 }, () => createProject({ title: "x" }));
      await Promise.allSettled(attempts);
      expect(await listProjects()).toHaveLength(MAX_GUEST_ROWS);
    });
  });

  it("limits guests per address, also when they arrive together", async () => {
    const results = await Promise.allSettled(Array.from({ length: MAX_GUESTS_PER_ADDRESS + 2 }, () => createGuest("same")));
    const ids = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
    expect(ids).toHaveLength(MAX_GUESTS_PER_ADDRESS);
    await expect(createGuest("same")).rejects.toThrow(GuestLimitError);
    for (const id of ids) await deleteGuest(id);
  });

  it("limits all guests together when the address is unknown", async () => {
    const ids = [];
    for (let active = 1; active < MAX_ACTIVE_GUESTS; active++) ids.push(await createGuest(null));
    await expect(createGuest(null)).rejects.toThrow(GuestLimitError);
    for (const id of ids) await deleteGuest(id);
  });
});

describe("removal", () => {
  it("survives a refresh, then ends and is deleted after the tab stays closed", async () => {
    await asGuest(async () => {
      const task = (await listTasks())[0];
      await createInboxItem({ content: "guest capture", source: "text" });
      await createFocusSession({
        taskId: task.id,
        durationMinutes: 15,
        mode: "focus",
        startedAt: new Date(Date.now() - 15 * 60_000).toISOString(),
      });
    });
    await markGuestClosed(guest);
    expect(await asGuest(listTasks)).not.toEqual([]);
    await keepGuest(guest);
    await purgeEndedGuests();
    expect(await asGuest(listTasks)).not.toEqual([]);

    const ownerRows = await rowsOf(schema.OWNER_TENANT);
    await setTenant(guest, { closedAt: ago(CLOSED_GRACE_MS) });
    await expect(asGuest(listTasks)).rejects.toThrow(GuestEndedError);
    await expect(keepGuest(guest)).rejects.toThrow(GuestEndedError);
    await purgeEndedGuests();
    expect((await rowsOf(guest)).flat()).toEqual([]);
    expect(await rowsOf(schema.OWNER_TENANT)).toEqual(ownerRows);
    expect((await (await getDb()).$client.execute("PRAGMA foreign_key_check")).rows).toEqual([]);
  });

  it("deletes a guest that went silent", async () => {
    await setTenant(guest, { lastSeenAt: ago(MAX_SILENCE_MS) });
    await purgeEndedGuests();
    expect((await rowsOf(guest)).flat()).toEqual([]);
  });

  it("never deletes the owner", async () => {
    await setTenant(schema.OWNER_TENANT, { lastSeenAt: ago(MAX_SILENCE_MS), closedAt: ago(CLOSED_GRACE_MS) });
    await deleteGuest(schema.OWNER_TENANT);
    await purgeEndedGuests();
    expect((await getPage(owner.page.id)).title).toBe(SECRET);
  });
});

describe("the owner's backup", () => {
  it("leaves guests out, and import and clear leave guests alone", async () => {
    const backup = await exportBackup();
    expect(JSON.stringify(backup)).not.toContain("Lisbon");
    const guestRows = await rowsOf(guest);
    await clearAllData();
    expect(await listPages()).toEqual([]);
    await importBackup(backup);
    expect(await rowsOf(guest)).toEqual(guestRows);
    expect((await getPage(owner.page.id)).title).toBe(SECRET);
  });
});

it("gives data from before guests existed to the owner", async () => {
  const migrations = readMigrationFiles({ migrationsFolder: "drizzle" });
  const guestMigration = migrations.findIndex(({ sql }) => sql.join().includes("CREATE TABLE `tenants`"));
  const client = createClient({ url: ":memory:" });
  try {
    await client.migrate(migrations.slice(0, guestMigration).flatMap(({ sql }) => sql));
    await client.batch([
      "INSERT INTO projects (id, title, createdAt) VALUES ('p', 'Old', '')",
      "INSERT INTO tasks (id, title, projectId, createdAt, updatedAt) VALUES ('t', 'Old', 'p', '', '')",
      `INSERT INTO settings (key, value) VALUES ('theme', '"light"'), ('language', '"ar"')`,
    ]);
    await client.migrate(migrations[guestMigration].sql);
    expect((await client.execute("SELECT tenantId, projectId FROM tasks")).rows).toMatchObject([
      { tenantId: "owner", projectId: "p" },
    ]);
    expect((await client.execute("SELECT * FROM settings ORDER BY key")).rows).toMatchObject([
      { tenantId: "owner", key: "language", value: '"ar"' },
      { tenantId: "owner", key: "theme", value: '"light"' },
    ]);
    expect((await client.execute("PRAGMA foreign_key_check")).rows).toEqual([]);
  } finally {
    client.close();
  }
});
