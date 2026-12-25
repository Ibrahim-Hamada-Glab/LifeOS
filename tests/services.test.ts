import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb } from "@/db/client";
import { addDays, todayLocal } from "@/lib/date";
import { DEFAULT_LIST_LIMIT } from "@/lib/limits";
import { runAsTenant } from "@/lib/tenant";
import { createGuest, deleteGuest } from "@/services/guests";
import { createHabit, deleteHabit, listHabitLogs, listHabits, setHabitLog } from "@/services/habits";
import { getJournalEntry, saveJournalEntry } from "@/services/journal";
import {
  createPage,
  deletePage,
  getDefaultPage,
  getPage,
  listPages,
  updatePage,
  updatePageSchema,
} from "@/services/pages";
import { createProject, deleteProject, listProjects } from "@/services/projects";
import { search } from "@/services/search";
import { getSettings, parseSettings, updateSettings, updateSettingsSchema } from "@/services/settings";
import { createTag, deleteTag, updateTag } from "@/services/tags";
import { createTask, getTask, listTasks, taskFilterSchema } from "@/services/tasks";

const folder = mkdtempSync(path.join(tmpdir(), "lifeos-"));

beforeAll(async () => {
  // Read when the first service call opens the database.
  process.env.LIFEOS_DB_PATH = path.join(folder, "test.db");
});

afterAll(async () => {
  (await getDb()).$client.close();
});

describe("starter data", () => {
  it("is added on first launch", async () => {
    expect((await listPages()).filter((p) => p.isFavorite).map((p) => p.title)).toEqual(["Welcome to LifeOS"]);
    expect((await listProjects()).map((p) => p.status)).toEqual(["active"]);
    expect(await listTasks()).toHaveLength(3);
    expect(await listTasks({ dueFrom: todayLocal(), dueTo: todayLocal() })).toHaveLength(1);
    expect(await listHabits()).toHaveLength(2);
  });
});

describe("pages", () => {
  it("moves subpages up when their parent is deleted", async () => {
    const top = await createPage({ title: "Top" });
    const middle = await createPage({ title: "Middle", parentId: top.id });
    const leaf = await createPage({ title: "Leaf", parentId: middle.id });
    await deletePage(middle.id);
    expect((await getPage(leaf.id)).parentId).toBe(top.id);
  });

  it("refuses to move a page inside its own subtree", async () => {
    const top = await createPage({ title: "Top" });
    const child = await createPage({ title: "Child", parentId: top.id });
    await expect(updatePage(top.id, { parentId: child.id })).rejects.toThrow(/inside itself/);
    await expect(updatePage(top.id, { parentId: top.id })).rejects.toThrow(/inside itself/);
  });

  it("rejects an empty patch and leaves omitted fields alone", async () => {
    expect(updatePageSchema.safeParse({}).success).toBe(false);
    const page = await createPage({ title: "Keep", content: "text", tags: ["a"] });
    expect(await updatePage(page.id, updatePageSchema.parse({ title: "New" }))).toMatchObject({ content: "text", tags: ["a"] });
  });

  it("selects the default page and the first page with a tag", async () => {
    const tagged = await createPage({ title: "Tagged default", tags: ["focus"] });
    expect((await getDefaultPage("focus"))?.id).toBe(tagged.id);
    expect(await getDefaultPage("missing-tag")).toBeNull();
    expect((await getDefaultPage(null))?.id).toBe((await listPages())[0].id);
  });
});

describe("links between items", () => {
  it("keeps tasks when their project is deleted", async () => {
    const project = await createProject({ title: "Temp" });
    const task = await createTask({ title: "Stays", projectId: project.id });
    await deleteProject(project.id);
    expect((await getTask(task.id)).projectId).toBeNull();
  });

  it("applies tag renames and deletes to tasks", async () => {
    const tag = await createTag({ name: "home" });
    const task = await createTask({ title: "Tagged", tags: ["home", "other"] });
    await updateTag(tag.id, { name: "house" });
    expect((await getTask(task.id)).tags.toSorted()).toEqual(["house", "other"]);
    await deleteTag(tag.id);
    expect((await getTask(task.id)).tags).toEqual(["other"]);
  });

  it("puts new tasks last", async () => {
    const first = await createTask({ title: "First" });
    expect((await createTask({ title: "Second" })).order).toBe(first.order + 1);
  });
});

describe("lists", () => {
  it("filters in the database", async () => {
    const yesterday = addDays(todayLocal(), -1);
    await createTask({ title: "Finished", status: "done", dueDate: yesterday });
    await createTask({ title: "Overdue", dueDate: yesterday });
    expect((await listTasks({ dueTo: yesterday, open: true })).map((t) => t.title)).toEqual(["Overdue"]);
    await createProject({ title: "Old", status: "archived" });
    expect((await listProjects({ status: "archived" })).map((p) => p.title)).toEqual(["Old"]);
    expect((await listPages({ isFavorite: true })).every((p) => p.isFavorite)).toBe(true);
  });

  it("returns one page at a time", async () => {
    const all = await listTasks();
    expect(await listTasks({ limit: 2, offset: 1 })).toEqual(all.slice(1, 3));
  });

  it("limits API requests by default, but not calls from the app", async () => {
    expect(taskFilterSchema.parse({}).limit).toBe(DEFAULT_LIST_LIMIT);
    for (let i = 0; i <= DEFAULT_LIST_LIMIT; i++) await createTask({ title: `Bulk ${i}` });
    expect((await listTasks()).at(-1)?.title).toBe(`Bulk ${DEFAULT_LIST_LIMIT}`);
    expect(await listTasks(taskFilterSchema.parse({}))).toHaveLength(DEFAULT_LIST_LIMIT);
  });

  it("reads filters from a query string and rejects an oversized limit", async () => {
    expect(taskFilterSchema.parse({ open: "false", limit: "10" })).toEqual({ open: false, limit: 10 });
    expect(taskFilterSchema.safeParse({ limit: "100000" }).success).toBe(false);
  });
});

describe("daily records", () => {
  it("keeps one log per habit and date, removed with the habit", async () => {
    const habit = await createHabit({ title: "Walk" });
    await setHabitLog({ habitId: habit.id, date: "2026-01-05", completed: true });
    await setHabitLog({ habitId: habit.id, date: "2026-01-05", completed: false });
    const range = { from: "2026-01-05", to: "2026-01-05" };
    expect((await listHabitLogs(range)).map((log) => log.completed)).toEqual([false]);
    expect((await listHabitLogs()).filter((log) => log.habitId === habit.id)).toHaveLength(1);
    await deleteHabit(habit.id);
    expect(await listHabitLogs(range)).toEqual([]);
  });

  it("keeps journal content when only the mood changes", async () => {
    await saveJournalEntry("2026-01-05", { content: "A good day" });
    await saveJournalEntry("2026-01-05", { mood: "happy" });
    expect(await getJournalEntry("2026-01-05")).toMatchObject({ content: "A good day", mood: "happy" });
  });
});

describe("settings and search", () => {
  it("starts dark and left to right, and saves changes", async () => {
    expect(await getSettings()).toMatchObject({ theme: "dark", language: "en" });
    await updateSettings({ language: "ar" });
    expect(await getSettings()).toMatchObject({ theme: "dark", language: "ar" });
  });

  it("saves language per tenant, refuses unknown languages, and ignores legacy direction", async () => {
    await updateSettings({ language: "en" });
    const guest = await createGuest(null);
    try {
      await runAsTenant(guest, () => updateSettings({ language: "ar" }));
      expect((await runAsTenant(guest, getSettings)).language).toBe("ar");
      expect((await getSettings()).language).toBe("en");
    } finally {
      await deleteGuest(guest);
    }

    expect(updateSettingsSchema.safeParse({ language: "fr" }).success).toBe(false);
    expect(updateSettingsSchema.safeParse({ language: "" }).success).toBe(false);
    expect(updateSettingsSchema.safeParse({ direction: "rtl" }).success).toBe(false);
    expect(parseSettings([{ key: "direction", value: '"rtl"' }])).toMatchObject({ language: "en" });
  });

  it("treats % as text and finds Arabic", async () => {
    await createPage({ title: "Growth 50%", content: "ملاحظة مهمة" });
    expect((await search("%")).map((r) => r.title)).toEqual(["Growth 50%"]);
    expect((await search("مهمة")).map((r) => r.title)).toEqual(["Growth 50%"]);
  });
});
