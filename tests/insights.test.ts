import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { manualSessionTimes } from "@/components/insights/manual-time";
import { getDb } from "@/db/client";
import { runWithTimeZone } from "@/lib/timezone";
import { runAsTenant } from "@/lib/tenant";
import { createFocusSession } from "@/services/focus";
import { createGuest } from "@/services/guests";
import { getWorkInsights } from "@/services/insights";
import { createProject, updateProject } from "@/services/projects";
import { createTask, deleteTask, getTask, updateTask } from "@/services/tasks";

const CAIRO = "Africa/Cairo";
const inCairo = <T>(work: () => T) => runWithTimeZone(CAIRO, work);

beforeAll(() => {
  process.env.LIFEOS_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "lifeos-insights-")), "test.db");
});
afterEach(() => vi.useRealTimers());
afterAll(async () => (await getDb()).$client.close());

/** Only the date is faked, so database calls still run. */
function setNow(iso: string) {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(iso) });
}

const logFocus = (completedAt: string, durationMinutes: number, taskId: string | null = null) =>
  createFocusSession({
    taskId,
    durationMinutes,
    mode: "focus",
    startedAt: new Date(Date.parse(completedAt) - durationMinutes * 60_000).toISOString(),
    completedAt,
  });

describe("task completion date", () => {
  it("is set once, kept through later edits, and cleared on reopening", async () => {
    setNow("2025-01-10T10:00:00.000Z");
    const task = await createTask({ title: "Finish me" });
    expect(task.completedAt).toBeNull();
    expect((await updateTask(task.id, { status: "done" })).completedAt).toBe("2025-01-10T10:00:00.000Z");

    setNow("2025-01-11T10:00:00.000Z");
    expect((await updateTask(task.id, { status: "done" })).completedAt).toBe("2025-01-10T10:00:00.000Z");
    expect((await updateTask(task.id, { title: "Renamed" })).completedAt).toBe("2025-01-10T10:00:00.000Z");
    expect((await updateTask(task.id, { status: "todo" })).completedAt).toBeNull();
  });

  it("is set on a task created as done", async () => {
    setNow("2025-01-10T10:00:00.000Z");
    expect((await createTask({ title: "Already done", status: "done" })).completedAt).toBe("2025-01-10T10:00:00.000Z");
  });

  it("is set on a finished recurring task but not on its next occurrence", async () => {
    setNow("2025-01-10T10:00:00.000Z");
    const task = await createTask({ title: "Repeat", dueDate: "2025-01-10", recurrenceRule: "daily" });
    const done = await updateTask(task.id, { status: "done" });
    expect(done.completedAt).toBe("2025-01-10T10:00:00.000Z");
    expect(done.nextOccurrence?.completedAt).toBeNull();
  });
});

describe("getWorkInsights", () => {
  it("puts sessions on local days and leaves breaks and other days out", async () => {
    // Cairo is UTC+2 in winter, so its 1 March begins at 22:00 UTC on 28 February.
    await logFocus("2025-02-28T21:59:59.000Z", 5);
    await logFocus("2025-02-28T22:00:00.000Z", 10);
    await logFocus("2025-03-07T21:59:59.000Z", 20);
    await logFocus("2025-03-07T22:00:00.000Z", 40);
    await createFocusSession({
      durationMinutes: 15,
      mode: "break",
      startedAt: "2025-03-03T10:00:00.000Z",
      completedAt: "2025-03-03T10:15:00.000Z",
    });

    const { days, current, previous } = await inCairo(() => getWorkInsights("2025-03-07"));
    expect(days.map((day) => day.date)).toEqual([
      "2025-03-01",
      "2025-03-02",
      "2025-03-03",
      "2025-03-04",
      "2025-03-05",
      "2025-03-06",
      "2025-03-07",
    ]);
    expect(days.map((day) => day.minutes)).toEqual([10, 0, 0, 0, 0, 0, 20]);
    expect(current.minutes).toBe(30);
    expect(previous.minutes).toBe(5);
  });

  it("groups time by project, with deleted tasks and tasks without a project apart", async () => {
    const project = await createProject({ title: "Dawaa", color: "#112233" });
    const first = await createTask({ title: "Guide", projectId: project.id });
    const second = await createTask({ title: "Fixes", projectId: project.id });
    const loose = await createTask({ title: "Loose" });
    const removed = await createTask({ title: "Removed" });
    await logFocus("2025-05-05T10:00:00.000Z", 30, first.id);
    await logFocus("2025-05-06T10:00:00.000Z", 40, second.id);
    await logFocus("2025-05-06T11:00:00.000Z", 20, loose.id);
    await logFocus("2025-05-06T12:00:00.000Z", 10, removed.id);
    await deleteTask(removed.id);

    const { projectTime } = await inCairo(() => getWorkInsights("2025-05-07"));
    expect(projectTime).toEqual([
      { id: project.id, project: { title: "Dawaa", color: "#112233" }, minutes: 70 },
      { id: "noProject", project: null, minutes: 20 },
      { id: "noTask", project: null, minutes: 10 },
    ]);
  });

  it("lists and counts tasks by the day they were completed", async () => {
    const project = await createProject({ title: "Reports" });
    const finish = async (title: string, at: string, projectId?: string) => {
      setNow(at);
      return updateTask((await createTask({ title, projectId })).id, { status: "done" });
    };
    await finish("Before", "2025-06-30T10:00:00.000Z");
    const older = await finish("Older", "2025-07-03T10:00:00.000Z", project.id);
    const newer = await finish("Newer", "2025-07-05T10:00:00.000Z");
    // Reopened work is not finished work.
    await updateTask((await finish("Reopened", "2025-07-05T11:00:00.000Z")).id, { status: "todo" });

    const { completedTasks, current, previous } = await inCairo(() => getWorkInsights("2025-07-08"));
    expect(completedTasks).toEqual([
      { id: newer.id, title: "Newer", completedAt: newer.completedAt, projectTitle: null },
      { id: older.id, title: "Older", completedAt: older.completedAt, projectTitle: "Reports" },
    ]);
    expect(current.completedTasks).toBe(2);
    expect(previous.completedTasks).toBe(1);
  });

  it("offers open tasks and every task completed in the period for logging time", async () => {
    const open = await createTask({ title: "Still open" });
    setNow("2025-08-01T10:00:00.000Z");
    const tooOld = await createTask({ title: "Too old", status: "done" });
    setNow("2025-08-12T10:00:00.000Z");
    const finished = [];
    for (let i = 0; i < 25; i += 1) finished.push(await createTask({ title: `Finished ${i}`, status: "done" }));

    const { completedTasks, loggableTasks } = await inCairo(() => getWorkInsights("2025-08-14"));
    expect(completedTasks).toHaveLength(20);
    // Open tasks come first, and only the fields the picker needs are read.
    expect(loggableTasks.slice(-25)).toEqual(finished.map(({ id, title }) => ({ id, title })));
    expect(loggableTasks.slice(0, -25)).toContainEqual({ id: open.id, title: "Still open" });
    expect(loggableTasks.map((task) => task.id)).not.toContain(tooOld.id);
  });

  it("names only active projects that have open tasks and got no time", async () => {
    const make = async (title: string) => {
      const project = await createProject({ title });
      return { project, task: await createTask({ title: `${title} task`, projectId: project.id }) };
    };
    const forgotten = await make("Forgotten");
    const worked = await make("Worked");
    const paused = await make("Paused");
    const finished = await make("Finished");
    await logFocus("2025-09-05T10:00:00.000Z", 25, worked.task.id);
    // Time before the period does not count.
    await logFocus("2025-08-20T10:00:00.000Z", 25, forgotten.task.id);
    await updateProject(paused.project.id, { status: "on_hold" });
    await updateTask(finished.task.id, { status: "done" });

    const { neglectedProjects } = await inCairo(() => getWorkInsights("2025-09-07"));
    expect(neglectedProjects).toContainEqual({
      id: forgotten.project.id,
      title: "Forgotten",
      color: forgotten.project.color,
      openTasks: 1,
    });
    const titles = neglectedProjects.map((project) => project.title);
    for (const title of ["Worked", "Paused", "Finished"]) expect(titles).not.toContain(title);
  });

  it("keeps guests and the owner apart", async () => {
    await logFocus("2025-11-05T10:00:00.000Z", 45);
    const guest = await createGuest("insights-test");
    const seen = await runAsTenant(guest, () => inCairo(() => getWorkInsights("2025-11-06")));
    expect(seen.current).toEqual({ minutes: 0, completedTasks: 0 });
    expect(seen.neglectedProjects.map((project) => project.title)).not.toContain("Forgotten");
  });
});

describe("manualSessionTimes", () => {
  const now = new Date("2026-12-27T22:30:00.000Z"); // 00:30 on 28 December in Cairo

  it("ends today's session now", () => {
    expect(manualSessionTimes("2026-12-28", 60, now, CAIRO)).toEqual({
      startedAt: "2026-12-27T21:30:00.000Z",
      completedAt: "2026-12-27T22:30:00.000Z",
    });
  });

  it("keeps an earlier day's session inside that day", () => {
    expect(manualSessionTimes("2026-12-27", 180, now, CAIRO)).toEqual({
      startedAt: "2026-12-27T07:00:00.000Z",
      completedAt: "2026-12-27T10:00:00.000Z",
    });
  });
});

it("still finds a task's completion date after a reload", async () => {
  setNow("2025-01-20T10:00:00.000Z");
  const task = await createTask({ title: "Stored", status: "done" });
  expect((await getTask(task.id)).completedAt).toBe("2025-01-20T10:00:00.000Z");
});
