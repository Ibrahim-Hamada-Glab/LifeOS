import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET as getFocusRoute, POST as postFocusRoute } from "@/app/api/focus/route";
import { GET as getFocusStatsRoute } from "@/app/api/focus/stats/route";
import { POST as convertInboxRoute } from "@/app/api/inbox/[id]/convert/route";
import { DELETE as deleteInboxRoute, PATCH as patchInboxRoute } from "@/app/api/inbox/[id]/route";
import { GET as getInboxRoute, POST as postInboxRoute } from "@/app/api/inbox/route";
import { PATCH as patchTaskRoute } from "@/app/api/tasks/[id]/route";
import { getDb } from "@/db/client";
import { addDays, todayLocal } from "@/lib/date";
import { MAX_TITLE } from "@/lib/limits";
import { matchShortcut } from "@/lib/shortcuts";
import { InvalidInputError } from "@/services/errors";
import { createFocusSession, getFocusStats, getTodayFocusMinutes, listFocusSessions } from "@/services/focus";
import {
  convertToNote,
  convertToTask,
  countUnprocessedInbox,
  createInboxItem,
  deriveInboxTitle,
  getInboxItem,
  listInboxItems,
} from "@/services/inbox";
import { createPage, getPage } from "@/services/pages";
import { createProject } from "@/services/projects";
import { createTask, deleteTask, getTask, listTasks, updateTask, updateTaskSchema } from "@/services/tasks";

const folder = mkdtempSync(path.join(tmpdir(), "lifeos-phase6-"));
const emptyContext = { params: Promise.resolve({}) };

function jsonRequest(url: string, method: string, body?: unknown) {
  return new Request(url, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

beforeAll(async () => {
  process.env.LIFEOS_DB_PATH = path.join(folder, "test.db");
});

afterAll(async () => {
  (await getDb()).$client.close();
});

describe("recurring tasks", () => {
  it("spawns the next occurrence for daily, weekly (interval > 1), monthly (clamped), and undated tasks", async () => {
    const project = await createProject({ title: "Ops" });

    const daily = await createTask({
      title: "Standup notes",
      description: "Daily check-in",
      priority: "high",
      dueDate: "2026-04-10",
      tags: ["team"],
      projectId: project.id,
      recurrenceRule: "daily",
      recurrenceInterval: 1,
    });
    const completedDaily = await updateTask(daily.id, { status: "done" });
    expect(completedDaily.nextOccurrence).toMatchObject({
      title: "Standup notes",
      description: "Daily check-in",
      status: "todo",
      priority: "high",
      dueDate: "2026-04-11",
      tags: ["team"],
      projectId: project.id,
      recurrenceRule: "daily",
      recurrenceInterval: 1,
      totalFocusMinutes: 0,
    });
    expect(completedDaily.nextOccurrence?.id).not.toBe(daily.id);

    // Re-patching an already-done recurring task must NOT create another occurrence.
    const countBefore = (await listTasks()).length;
    const repatched = await updateTask(daily.id, { status: "done", title: "Standup notes (edited)" });
    expect(repatched.nextOccurrence).toBeUndefined();
    expect((await listTasks()).length).toBe(countBefore);

    const biweekly = await createTask({
      title: "Sprint retro",
      dueDate: "2026-04-01",
      recurrenceRule: "weekly",
      recurrenceInterval: 2,
    });
    const completedBiweekly = await updateTask(biweekly.id, { status: "done" });
    expect(completedBiweekly.nextOccurrence?.dueDate).toBe("2026-04-15");

    const monthly = await createTask({
      title: "Pay rent",
      dueDate: "2026-01-31",
      recurrenceRule: "monthly",
      recurrenceInterval: 1,
    });
    const completedMonthly = await updateTask(monthly.id, { status: "done" });
    expect(completedMonthly.nextOccurrence?.dueDate).toBe("2026-02-28");

    const undated = await createTask({
      title: "Water plants",
      dueDate: null,
      recurrenceRule: "daily",
    });
    const completedUndated = await updateTask(undated.id, { status: "done" });
    expect(completedUndated.nextOccurrence?.dueDate).toBe(addDays(todayLocal(), 1));
  });

  it("returns nextOccurrence over PATCH /api/tasks/:id and rejects direct totalFocusMinutes writes", async () => {
    expect(updateTaskSchema.safeParse({ totalFocusMinutes: 999 }).success).toBe(false);

    const task = await createTask({
      title: "Weekly review",
      dueDate: "2026-05-01",
      recurrenceRule: "weekly",
    });
    const res = await patchTaskRoute(
      jsonRequest(`http://localhost/api/tasks/${task.id}`, "PATCH", { status: "done" }),
      { params: Promise.resolve({ id: task.id }) },
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("done");
    expect(body.nextOccurrence).toMatchObject({
      title: "Weekly review",
      status: "todo",
      dueDate: "2026-05-08",
    });

    const plain = await createTask({ title: "One-off" });
    const plainDone = await updateTask(plain.id, { status: "done" });
    expect(plainDone.nextOccurrence).toBeUndefined();
  });
});

describe("focus sessions", () => {
  it("increments task totalFocusMinutes and today's stats for focus mode, but not for break mode", async () => {
    const task = await createTask({ title: "Deep work" });
    const now = new Date();
    const start1 = new Date(now.getTime() - 25 * 60_000).toISOString();
    const end1 = now.toISOString();

    const beforeToday = await getTodayFocusMinutes();
    const saved1 = await createFocusSession({
      taskId: task.id,
      durationMinutes: 25,
      mode: "focus",
      startedAt: start1,
      completedAt: end1,
    });
    expect(saved1.taskTotalFocusMinutes).toBe(25);
    expect((await getTask(task.id)).totalFocusMinutes).toBe(25);
    expect(await getTodayFocusMinutes()).toBe(beforeToday + 25);

    // Finish-early 1-minute session via HTTP route
    const res = await postFocusRoute(
      jsonRequest("http://localhost/api/focus", "POST", {
        taskId: task.id,
        durationMinutes: 1,
        mode: "focus",
        startedAt: new Date(now.getTime() - 60_000).toISOString(),
        completedAt: end1,
      }),
      emptyContext,
    );
    expect(res.status).toBe(201);
    const created = await res.json();
    expect(created.taskTotalFocusMinutes).toBe(26);
    expect((await getTask(task.id)).totalFocusMinutes).toBe(26);

    // Break session does not increment task or daily focus minutes
    const breakSession = await createFocusSession({
      taskId: task.id,
      durationMinutes: 5,
      mode: "break",
      startedAt: new Date(now.getTime() - 5 * 60_000).toISOString(),
      completedAt: end1,
    });
    expect(breakSession.taskTotalFocusMinutes).toBeNull();
    expect((await getTask(task.id)).totalFocusMinutes).toBe(26);
    expect(await getTodayFocusMinutes()).toBe(beforeToday + 26);

    // GET /api/focus and GET /api/focus/stats
    const listRes = await getFocusRoute(new Request(`http://localhost/api/focus?taskId=${task.id}`), emptyContext);
    expect(listRes.status).toBe(200);
    expect(await listRes.json()).toHaveLength(3);

    const statsRes = await getFocusStatsRoute(new Request("http://localhost/api/focus/stats"), emptyContext);
    expect(statsRes.status).toBe(200);
    const stats = await statsRes.json();
    expect(stats.todayMinutes).toBe(beforeToday + 26);
    expect(stats.topTasks[0]).toMatchObject({ taskId: task.id, title: "Deep work", minutes: 26 });

    // Deleting the linked task preserves focus history via ON DELETE SET NULL
    await deleteTask(task.id);
    expect(await getTodayFocusMinutes()).toBe(beforeToday + 26);
    const sessions = await listFocusSessions({ mode: "focus" });
    expect(sessions.some((s) => s.id === saved1.id && s.taskId === null)).toBe(true);
    expect((await getFocusStats()).todayMinutes).toBe(beforeToday + 26);
  });

  it("rejects sessions whose completedAt precedes startedAt", async () => {
    const res = await postFocusRoute(
      jsonRequest("http://localhost/api/focus", "POST", {
        durationMinutes: 10,
        mode: "focus",
        startedAt: "2026-06-01T10:10:00.000Z",
        completedAt: "2026-06-01T10:00:00.000Z",
      }),
      emptyContext,
    );
    expect(res.status).toBe(400);
  });
});

describe("quick capture inbox", () => {
  it("derives safe titles for multi-line and long captures", () => {
    expect(deriveInboxTitle("\n  First line  \nSecond line")).toBe("First line");
    const long = "a".repeat(MAX_TITLE + 50);
    expect(deriveInboxTitle(long)).toHaveLength(MAX_TITLE);
  });

  it("supports CRUD, voice source, convertToTask, convertToNote, and double-convert protection", async () => {
    const createRes = await postInboxRoute(
      jsonRequest("http://localhost/api/inbox", "POST", {
        content: "Buy coffee beans\nMedium roast from local roaster",
        source: "voice",
      }),
      emptyContext,
    );
    expect(createRes.status).toBe(201);
    const voiceItem = await createRes.json();
    expect(voiceItem).toMatchObject({ source: "voice", processed: false });

    const countBefore = await countUnprocessedInbox();
    expect(countBefore).toBeGreaterThanOrEqual(1);

    // Failed conversion (missing project) rolls back processed to false
    await expect(convertToTask(voiceItem.id, { projectId: "missing-project" })).rejects.toThrow(
      "A linked item does not exist",
    );
    expect((await getInboxItem(voiceItem.id)).processed).toBe(false);

    // Convert to task via HTTP route
    const toTaskRes = await convertInboxRoute(
      jsonRequest(`http://localhost/api/inbox/${voiceItem.id}/convert`, "POST", {
        target: "task",
        priority: "high",
        dueDate: "2026-06-10",
      }),
      { params: Promise.resolve({ id: voiceItem.id }) },
    );
    expect(toTaskRes.status).toBe(201);
    const toTaskBody = await toTaskRes.json();
    expect(toTaskBody.inboxItem.processed).toBe(true);
    expect(toTaskBody.task).toMatchObject({
      title: "Buy coffee beans",
      description: "Buy coffee beans\nMedium roast from local roaster",
      priority: "high",
      dueDate: "2026-06-10",
    });

    // Double-converting returns 400 inboxAlreadyProcessed
    const dupRes = await convertInboxRoute(
      jsonRequest(`http://localhost/api/inbox/${voiceItem.id}/convert`, "POST", { target: "note" }),
      { params: Promise.resolve({ id: voiceItem.id }) },
    );
    expect(dupRes.status).toBe(400);
    expect(await dupRes.json()).toMatchObject({ code: "inboxAlreadyProcessed" });
    await expect(convertToTask(voiceItem.id)).rejects.toThrow(InvalidInputError);

    // Convert to note with bare parentId argument
    const parentNote = await createPage({ title: "Ideas Folder" });
    const noteThought = await createInboxItem({ content: "Arabic note idea\nتفاصيل الفكرة", source: "text" });
    const converted = await convertToNote(noteThought.id, parentNote.id);
    expect(converted.inboxItem.processed).toBe(true);
    expect(converted.note).toMatchObject({
      title: "Arabic note idea",
      content: "Arabic note idea\nتفاصيل الفكرة",
      parentId: parentNote.id,
    });
    expect((await getPage(converted.note.id)).parentId).toBe(parentNote.id);

    // PATCH and DELETE via HTTP routes
    const extra = await createInboxItem({ content: "Draft thought", source: "text" });
    const patchRes = await patchInboxRoute(
      jsonRequest(`http://localhost/api/inbox/${extra.id}`, "PATCH", { content: "Updated thought" }),
      { params: Promise.resolve({ id: extra.id }) },
    );
    expect(patchRes.status).toBe(200);
    expect((await patchRes.json()).content).toBe("Updated thought");

    const listRes = await getInboxRoute(new Request("http://localhost/api/inbox?processed=false"), emptyContext);
    expect(listRes.status).toBe(200);
    expect((await listRes.json()).some((item: { id: string }) => item.id === extra.id)).toBe(true);

    const delRes = await deleteInboxRoute(new Request(`http://localhost/api/inbox/${extra.id}`, { method: "DELETE" }), {
      params: Promise.resolve({ id: extra.id }),
    });
    expect(delRes.status).toBe(204);
    expect((await listInboxItems()).some((item) => item.id === extra.id)).toBe(false);
  });
});

describe("keyboard shortcut Alt+I", () => {
  it("matches Alt+I on both Latin and non-Latin keyboard layouts and ignores Ctrl+Alt+I", () => {
    const mk = (init: Partial<KeyboardEvent>) =>
      ({
        key: "",
        code: "",
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        target: null,
        ...init,
      }) as KeyboardEvent;

    expect(matchShortcut(mk({ altKey: true, key: "i", code: "KeyI" }))).toBe("inbox");
    expect(matchShortcut(mk({ altKey: true, key: "ه", code: "KeyI" }))).toBe("inbox");
    expect(matchShortcut(mk({ altKey: true, ctrlKey: true, key: "i", code: "KeyI" }))).toBeNull();
  });
});
