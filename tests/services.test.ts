import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDb } from "@/db/client";
import { addDays, todayLocal } from "@/lib/date";
import { DEFAULT_LIST_LIMIT } from "@/lib/limits";
import { createHabit, deleteHabit, listHabitLogs, listHabits, setHabitLog } from "@/services/habits";
import { getJournalEntry, saveJournalEntry } from "@/services/journal";
import { createPage, deletePage, getPage, listPages, updatePage, updatePageSchema } from "@/services/pages";
import { createProject, deleteProject, listProjects } from "@/services/projects";
import { search } from "@/services/search";
import { getSettings, updateSettings } from "@/services/settings";
import { createTag, deleteTag, updateTag } from "@/services/tags";
import { createTask, getTask, listTasks, taskFilterSchema } from "@/services/tasks";

const folder = mkdtempSync(path.join(tmpdir(), "lifeos-"));

beforeAll(() => {
  // Read when the first service call opens the database.
  process.env.LIFEOS_DB_PATH = path.join(folder, "test.db");
});

afterAll(() => {
  getDb().$client.close();
  rmSync(folder, { recursive: true });
});

describe("starter data", () => {
  it("is added on first launch", () => {
    expect(listPages().filter((p) => p.isFavorite).map((p) => p.title)).toEqual(["Welcome to LifeOS"]);
    expect(listProjects().map((p) => p.status)).toEqual(["active"]);
    expect(listTasks()).toHaveLength(3);
    expect(listTasks({ dueFrom: todayLocal(), dueTo: todayLocal() })).toHaveLength(1);
    expect(listHabits()).toHaveLength(2);
  });
});

describe("pages", () => {
  it("moves subpages up when their parent is deleted", () => {
    const top = createPage({ title: "Top" });
    const middle = createPage({ title: "Middle", parentId: top.id });
    const leaf = createPage({ title: "Leaf", parentId: middle.id });
    deletePage(middle.id);
    expect(getPage(leaf.id).parentId).toBe(top.id);
  });

  it("refuses to move a page inside its own subtree", () => {
    const top = createPage({ title: "Top" });
    const child = createPage({ title: "Child", parentId: top.id });
    expect(() => updatePage(top.id, { parentId: child.id })).toThrow(/inside itself/);
    expect(() => updatePage(top.id, { parentId: top.id })).toThrow(/inside itself/);
  });

  it("rejects an empty patch and leaves omitted fields alone", () => {
    expect(updatePageSchema.safeParse({}).success).toBe(false);
    const page = createPage({ title: "Keep", content: "text", tags: ["a"] });
    expect(updatePage(page.id, updatePageSchema.parse({ title: "New" }))).toMatchObject({ content: "text", tags: ["a"] });
  });
});

describe("links between items", () => {
  it("keeps tasks when their project is deleted", () => {
    const project = createProject({ title: "Temp" });
    const task = createTask({ title: "Stays", projectId: project.id });
    deleteProject(project.id);
    expect(getTask(task.id).projectId).toBeNull();
  });

  it("applies tag renames and deletes to tasks", () => {
    const tag = createTag({ name: "home" });
    const task = createTask({ title: "Tagged", tags: ["home", "other"] });
    updateTag(tag.id, { name: "house" });
    expect(getTask(task.id).tags.toSorted()).toEqual(["house", "other"]);
    deleteTag(tag.id);
    expect(getTask(task.id).tags).toEqual(["other"]);
  });

  it("puts new tasks last", () => {
    const first = createTask({ title: "First" });
    expect(createTask({ title: "Second" }).order).toBe(first.order + 1);
  });
});

describe("lists", () => {
  it("filters in the database", () => {
    const yesterday = addDays(todayLocal(), -1);
    createTask({ title: "Finished", status: "done", dueDate: yesterday });
    createTask({ title: "Overdue", dueDate: yesterday });
    expect(listTasks({ dueTo: yesterday, open: true }).map((t) => t.title)).toEqual(["Overdue"]);
    createProject({ title: "Old", status: "archived" });
    expect(listProjects({ status: "archived" }).map((p) => p.title)).toEqual(["Old"]);
    expect(listPages({ isFavorite: true }).every((p) => p.isFavorite)).toBe(true);
  });

  it("returns one page at a time", () => {
    const all = listTasks();
    expect(listTasks({ limit: 2, offset: 1 })).toEqual(all.slice(1, 3));
  });

  it("limits API requests by default, but not calls from the app", () => {
    expect(taskFilterSchema.parse({}).limit).toBe(DEFAULT_LIST_LIMIT);
    for (let i = 0; i <= DEFAULT_LIST_LIMIT; i++) createTask({ title: `Bulk ${i}` });
    expect(listTasks().at(-1)?.title).toBe(`Bulk ${DEFAULT_LIST_LIMIT}`);
    expect(listTasks(taskFilterSchema.parse({}))).toHaveLength(DEFAULT_LIST_LIMIT);
  });

  it("reads filters from a query string and rejects an oversized limit", () => {
    expect(taskFilterSchema.parse({ open: "false", limit: "10" })).toEqual({ open: false, limit: 10 });
    expect(taskFilterSchema.safeParse({ limit: "100000" }).success).toBe(false);
  });
});

describe("daily records", () => {
  it("keeps one log per habit and date, removed with the habit", () => {
    const habit = createHabit({ title: "Walk" });
    setHabitLog({ habitId: habit.id, date: "2026-01-05", completed: true });
    setHabitLog({ habitId: habit.id, date: "2026-01-05", completed: false });
    const range = { from: "2026-01-05", to: "2026-01-05" };
    expect(listHabitLogs(range).map((log) => log.completed)).toEqual([false]);
    expect(listHabitLogs().filter((log) => log.habitId === habit.id)).toHaveLength(1);
    deleteHabit(habit.id);
    expect(listHabitLogs(range)).toEqual([]);
  });

  it("keeps journal content when only the mood changes", () => {
    saveJournalEntry("2026-01-05", { content: "A good day" });
    saveJournalEntry("2026-01-05", { mood: "happy" });
    expect(getJournalEntry("2026-01-05")).toMatchObject({ content: "A good day", mood: "happy" });
  });
});

describe("settings and search", () => {
  it("starts dark and left to right, and saves changes", () => {
    expect(getSettings()).toMatchObject({ theme: "dark", direction: "ltr" });
    updateSettings({ direction: "rtl" });
    expect(getSettings()).toMatchObject({ theme: "dark", direction: "rtl" });
  });

  it("treats % as text and finds Arabic", () => {
    createPage({ title: "Growth 50%", content: "ملاحظة مهمة" });
    expect(search("%").map((r) => r.title)).toEqual(["Growth 50%"]);
    expect(search("مهمة").map((r) => r.title)).toEqual(["Growth 50%"]);
  });
});
