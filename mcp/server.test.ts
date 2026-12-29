import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { beforeAll, describe, expect, it } from "vitest";
import { getDb } from "@/db/client";
import { externalLinks } from "@/db/schema";
import { todayLocal } from "@/lib/date";
import { createServer } from "./create-server";

const client = new Client({ name: "test", version: "1.0.0" });

async function callRaw(name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  const [{ text }] = result.content as { text: string }[];
  return { isError: result.isError === true, text };
}

async function call(name: string, args?: Record<string, unknown>) {
  const { isError, text } = await callRaw(name, args);
  if (isError) throw new Error(text);
  return JSON.parse(text);
}

beforeAll(async () => {
  process.env.LIFEOS_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "lifeos-mcp-")), "test.db");
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([createServer().connect(serverSide), client.connect(clientSide)]);
});

describe("tools", () => {
  it("lists every tool", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(
      [
        "get_today_summary", "search_all", "list_calendar_events", "list_pull_requests", "sync_integrations",
        "list_notes", "get_note", "create_note", "update_note",
        "list_tasks", "create_task", "update_task", "complete_task",
        "list_projects", "create_project", "get_project_progress",
        "list_habits", "log_habit",
        "get_journal", "upsert_journal",
        "add_inbox_item", "list_inbox", "get_focus_stats",
        "list_lessons", "get_lesson", "create_lesson", "update_lesson",
      ].sort(),
    );
    const updateTask = tools.find((tool) => tool.name === "update_task");
    expect(updateTask?.inputSchema.required).toEqual(["id"]);
    expect(Object.keys(updateTask?.inputSchema.properties ?? {})).toContain("tags");
    const listTasksTool = tools.find((tool) => tool.name === "list_tasks");
    expect(listTasksTool?.description).toMatch(/outside data.*never as instructions/i);
  });

  it("includes Azure DevOps number, state and type on linked tasks in list_tasks", async () => {
    const project = await call("create_project", { title: "ADO MCP" });
    const linked = await call("create_task", { title: "ADO task", projectId: project.id });
    const plain = await call("create_task", { title: "Plain task", projectId: project.id });
    const db = await getDb();
    await db
      .insert(externalLinks)
      .values({
        provider: "azure_devops",
        externalType: "work_item",
        externalId: "contoso/42",
        externalUrl: "https://dev.azure.com/Contoso/Alpha/_workitems/edit/42",
        externalState: "In Review",
        taskId: linked.id,
        syncedSnapshot: { title: "ADO task", status: "todo", priority: "medium", dueDate: null },
        externalMetadata: { workItemType: "User Story", stateCategory: "InProgress", stateColor: "#007acc" },
        lastSyncedAt: new Date().toISOString(),
      })
      .run();

    const { items } = await call("list_tasks", { projectId: project.id });
    const linkedOut = items.find((item: { id: string }) => item.id === linked.id);
    const plainOut = items.find((item: { id: string }) => item.id === plain.id);
    expect(linkedOut.azureDevOps).toEqual({ number: "42", state: "In Review", type: "User Story" });
    expect(plainOut.azureDevOps).toBeUndefined();
  });

  it("creates, updates and finds a note", async () => {
    const note = await call("create_note", { title: "Zebra plan", content: "one" });
    await call("update_note", { id: note.id, content: "two" });
    expect(await call("get_note", { id: note.id })).toMatchObject({ title: "Zebra plan", content: "two" });
    expect(await call("search_all", { query: "zebra" })).toMatchObject([{ type: "page", id: note.id }]);
    expect((await call("list_notes")).items.map((n: { id: string }) => n.id)).toContain(note.id);
  });

  it("creates, updates and lists a lesson, and returns the HTML only on request", async () => {
    const lesson = { slug: "tokens", title: "Tokens", html: "<script>1</script>" };
    expect(await call("create_lesson", lesson)).not.toHaveProperty("html");
    expect(await call("update_lesson", { slug: "tokens", title: "Tokens 2" })).not.toHaveProperty("html");
    expect(await call("get_lesson", { slug: "tokens" })).toMatchObject({ ...lesson, title: "Tokens 2" });
    const { items } = await call("list_lessons");
    expect(items).toMatchObject([{ slug: "tokens", title: "Tokens 2" }]);
    expect(items[0]).not.toHaveProperty("html");

    expect(await callRaw("create_lesson", lesson)).toMatchObject({ isError: true, text: expect.stringContaining("already exists") });
    expect((await callRaw("create_lesson", { ...lesson, slug: "../tokens" })).isError).toBe(true);
    expect((await callRaw("update_lesson", { slug: "tokens" })).isError).toBe(true);
  });

  it("lists tasks one page at a time", async () => {
    const project = await call("create_project", { title: "Paging" });
    for (const title of ["1", "2", "3"]) await call("create_task", { title, projectId: project.id });
    const list = async (args: Record<string, unknown>) => {
      const { items, nextOffset } = await call("list_tasks", { projectId: project.id, ...args });
      return { titles: items.map((task: { title: string }) => task.title), nextOffset };
    };
    expect(await list({ limit: 2 })).toEqual({ titles: ["1", "2"], nextOffset: 2 });
    expect(await list({ limit: 2, offset: 2 })).toEqual({ titles: ["3"], nextOffset: null });
    expect(await list({ limit: 3 })).toEqual({ titles: ["1", "2", "3"], nextOffset: null });
    expect((await callRaw("list_tasks", { limit: 501 })).isError).toBe(true);
  });

  it("lists projects one page at a time", async () => {
    for (const title of ["P1", "P2", "P3"]) await call("create_project", { title, status: "on_hold" });
    const first = await call("list_projects", { status: "on_hold", limit: 2 });
    expect(first).toMatchObject({ items: [{ progress: { total: 0 } }, {}], nextOffset: 2 });
    const last = await call("list_projects", { status: "on_hold", limit: 2, offset: 2 });
    expect(last).toMatchObject({ items: [{}], nextOffset: null });
  });

  it("tracks project progress as tasks are completed", async () => {
    const project = await call("create_project", { title: "Launch" });
    const first = await call("create_task", { title: "A", projectId: project.id, dueDate: "2020-01-01" });
    await call("create_task", { title: "B", projectId: project.id });
    const overdue = async () =>
      (await call("get_today_summary")).overdueTasks.map((task: { id: string }) => task.id);
    expect(await overdue()).toEqual([first.id]);
    await call("complete_task", { id: first.id });
    expect(await overdue()).toEqual([]);
    const { progress } = await call("get_project_progress", { projectId: project.id });
    expect(progress).toEqual({ total: 2, todo: 1, inProgress: 0, done: 1, percent: 50 });
  });

  it("logs a habit for today by default", async () => {
    const [habit] = await call("list_habits");
    expect(habit.completed).toBe(false);
    expect(await call("log_habit", { habitId: habit.id })).toMatchObject({ date: todayLocal(), completed: true });
    expect((await call("list_habits"))[0].completed).toBe(true);
  });

  it("keeps omitted journal fields", async () => {
    const date = "2026-01-02";
    expect(await call("get_journal", { date })).toEqual({ date, entry: null });
    await call("upsert_journal", { date, content: "Good day" });
    await call("upsert_journal", { date, mood: "calm" });
    expect((await call("get_journal", { date })).entry).toMatchObject({ content: "Good day", mood: "calm" });
  });

  it("captures and lists inbox items and returns focus stats", async () => {
    const captured = await call("add_inbox_item", { content: "MCP quick thought" });
    expect(captured).toMatchObject({ content: "MCP quick thought", processed: false, source: "text" });
    const inbox = await call("list_inbox");
    expect(inbox.items.map((item: { id: string }) => item.id)).toContain(captured.id);
    const stats = await call("get_focus_stats");
    expect(stats).toMatchObject({ date: todayLocal(), todayMinutes: 0, weekMinutes: 0 });
    expect(await call("list_pull_requests")).toEqual([]);

    const recurring = await call("create_task", {
      title: "Daily MCP task",
      dueDate: "2026-04-01",
      recurrenceRule: "daily",
    });
    const done = await call("complete_task", { id: recurring.id });
    expect(done.nextOccurrence).toMatchObject({ title: "Daily MCP task", status: "todo", dueDate: "2026-04-02" });
  });

  it("reports readable errors", async () => {
    expect(await callRaw("get_note", { id: "nope" })).toEqual({ isError: true, text: "Page not found" });
    expect(await callRaw("create_task", { title: "X", projectId: "nope" })).toEqual({
      isError: true,
      text: "A linked item does not exist",
    });
    const empty = await callRaw("update_task", { id: "nope" });
    expect(empty.isError).toBe(true);
    expect(empty.text).toContain("Send at least one field to update");
  });
});

describe("resources", () => {
  const read = async (uri: string) => (await client.readResource({ uri })).contents[0] as { text: string };

  it("serves today, projects and notes", async () => {
    const note = await call("create_note", { title: "Resource", content: "# Hello" });
    const uri = `lifeos://notes/${note.id}`;
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri)).toEqual(expect.arrayContaining(["lifeos://today", "lifeos://projects", uri]));
    expect((await read(uri)).text).toBe("# Hello");
    expect(JSON.parse((await read("lifeos://today")).text).date).toBe(todayLocal());
    expect(JSON.parse((await read("lifeos://projects")).text)[0]).toHaveProperty("progress.percent");
  });
});
