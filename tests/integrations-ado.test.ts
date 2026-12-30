import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllData, exportBackup, importBackup, upgradeBackup } from "@/app/api/backup/backup";
import { PATCH as patchIntegrationSettings } from "@/app/api/integrations/settings/route";
import { getDb } from "@/db/client";
import { externalLinks, OWNER_TENANT, settings, tasks } from "@/db/schema";
import { activeStateFilter, normalizeStateColor } from "@/lib/ado-states";
import { createGuestSession, GUEST_COOKIE } from "@/lib/auth";
import { runAsTenant } from "@/lib/tenant";
import { runWithTimeZone } from "@/lib/timezone";
import { proxy } from "@/proxy";
import { GuestNotAllowedError, InvalidInputError } from "@/services/errors";
import { requestAzure } from "@/services/integrations/azure-devops";
import {
  ADO_CONNECTION_KEYS,
  ADO_LEGACY_PAT_KEY,
  assertAzureOrgUrl,
  disconnectAzureDevOps,
  getAzureDevOpsConfig,
  getPublicIntegrationSettings,
} from "@/services/integrations/config";
import { listTaskLinks } from "@/services/integrations/source-links";
import { syncIntegrations } from "@/services/integrations/sync";
import {
  connectAndSyncAzureDevOps,
  saveAzureDevOpsStateSettings,
  syncAzureDevOps,
} from "@/services/integrations/work-items";
import { createProject } from "@/services/projects";
import { deleteTask, listTasks, updateTask } from "@/services/tasks";

/** Stands in for the cookies of a real request, which only exist inside Next.js. Here nobody is logged in. */
vi.mock("next/headers.js", () => ({ cookies: async () => ({ get: () => undefined }) }));

const PAT = "secretpat0123456789abcdefWXYZ";
const ORG_URL = "https://dev.azure.com/Contoso";
const CONNECTION = {
  project: "Alpha Team",
  targetProjectId: null,
};

type Fields = Record<string, unknown>;
type RawItem = Fields & { _rev?: number };
type TypeStates = Record<string, { name: string; color?: string; category?: string }[]>;

const DEFAULT_TYPES: TypeStates = {
  "User Story": [
    { name: "New", color: "b2b2b2", category: "Proposed" },
    { name: "Active", color: "007acc", category: "InProgress" },
    { name: "Resolved", color: "ff9d00", category: "Resolved" },
    { name: "Closed", color: "339933", category: "Completed" },
    { name: "Removed", color: "ffffff", category: "Removed" },
  ],
};

const item = (title: string, more: RawItem = {}): RawItem => ({
  "System.Title": title,
  "System.State": "Active",
  "System.TeamProject": "Alpha Team",
  "System.WorkItemType": "User Story",
  ...more,
});

type ServeOptions = {
  types?: TypeStates | "fail" | "auth-fail";
  disabledTypes?: string[];
};

/** A stand-in for Azure DevOps: answers discovery, WIQL (`open`), and workitemsbatch (`items`). */
function serve(open: number[], items: Record<number, RawItem>, options: ServeOptions = {}) {
  const { types = DEFAULT_TYPES, disabledTypes = [] } = options;
  const fetched = vi.fn(async (url: URL, init: RequestInit) => {
    if (url.pathname.endsWith("/_apis/wit/workitemtypes")) {
      if (types === "fail") return new Response("boom", { status: 500 });
      if (types === "auth-fail") return new Response("no", { status: 401 });
      const value = [
        ...Object.keys(types).map((name) => ({ name, isDisabled: false })),
        ...disabledTypes.map((name) => ({ name, isDisabled: true })),
      ];
      return Response.json({ value });
    }
    const statesMatch = /\/_apis\/wit\/workitemtypes\/([^/]+)\/states$/.exec(url.pathname);
    if (statesMatch) {
      if (types === "fail") return new Response("boom", { status: 500 });
      if (types === "auth-fail") return new Response("no", { status: 401 });
      const typeName = decodeURIComponent(statesMatch[1]);
      return Response.json({ value: types[typeName] ?? [] });
    }
    if (url.pathname.endsWith("/wiql")) return Response.json({ workItems: open.map((id) => ({ id })) });
    const { ids } = JSON.parse(String(init.body)) as { ids: number[] };
    return Response.json({
      value: ids.map((id) => {
        const entry = items[id];
        if (!entry) return null;
        const { _rev, ...fields } = entry;
        return _rev !== undefined ? { id, rev: _rev, fields } : { id, fields };
      }),
    });
  });
  vi.stubGlobal("fetch", fetched);
  return fetched;
}

const callsEndingWith = (fetched: ReturnType<typeof serve>, suffix: string) =>
  fetched.mock.calls.filter(([url]) => url.pathname.endsWith(suffix));

const taskTitled = async (title: string) => (await listTasks()).find((task) => task.title === title)!;
const stateOf = async (taskId: string) => (await listTaskLinks())[taskId]?.state;

beforeAll(() => {
  process.env.LIFEOS_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "lifeos-ado-")), "test.db");
});
beforeEach(async () => {
  vi.stubEnv("AZURE_DEVOPS_PAT", PAT);
  vi.stubEnv("AZURE_DEVOPS_ORG_URL", ORG_URL);
  await clearAllData();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
afterAll(async () => {
  (await getDb()).$client.close();
});

describe("the organization address", () => {
  it("accepts both address forms as the same organization", () => {
    expect(assertAzureOrgUrl(" https://dev.azure.com/Contoso/ ")).toEqual({
      orgUrl: "https://dev.azure.com/Contoso",
      organization: "contoso",
    });
    expect(assertAzureOrgUrl("https://contoso.visualstudio.com")).toEqual({
      orgUrl: "https://contoso.visualstudio.com",
      organization: "contoso",
    });
  });

  it.each([
    "http://dev.azure.com/contoso",
    "https://dev.azure.com",
    "https://dev.azure.com/contoso/project",
    "https://dev.azure.com:8443/contoso",
    "https://user:pass@dev.azure.com/contoso",
    "https://dev.azure.com.evil.example/contoso",
    "https://visualstudio.com",
    "https://a.b.visualstudio.com",
    "https://127.0.0.1/contoso",
    "https://dev.azure.com/contoso?x=1",
  ])("refuses %s", (url) => {
    expect(() => assertAzureOrgUrl(url)).toThrow(InvalidInputError);
  });

  it.each(["https://evil.example/", "https://other.visualstudio.com/", "https://dev.azure.com/OtherOrg/"])(
    "does not send the token to a redirect target (%s)",
    async (location) => {
      const fetched = vi.fn(async (_url: URL) => new Response(null, { status: 302, headers: { location } }));
      vi.stubGlobal("fetch", fetched);
      await expect(connectAndSyncAzureDevOps(CONNECTION)).rejects.toMatchObject({ code: "adoFetchFailed" });
      for (const [url] of fetched.mock.calls) {
        expect(url.href.startsWith("https://dev.azure.com/Contoso/")).toBe(true);
      }
    },
  );

  it.each([
    [() => new Response("no", { status: 401 }), "adoAuthFailed"],
    [() => new Response("<html>sign in</html>", { status: 203 }), "adoAuthFailed"],
    [() => new Response("x".repeat(2_000_001)), "adoTooLarge"],
  ])("reports a bad answer without the token", async (makeResponse, code) => {
    vi.stubGlobal("fetch", vi.fn(async () => makeResponse()));
    const error = await connectAndSyncAzureDevOps(CONNECTION).catch((cause: Error) => cause);
    expect(error).toMatchObject({ code });
    expect((error as Error).message).not.toContain(PAT);
  });
});

describe("work item sync", () => {
  it("queries only open items of the project and turns them into tasks with metadata", async () => {
    const project = await createProject({ title: "Work" });
    const fetched = serve([1, 2], {
      1: item("Fix login", {
        _rev: 4,
        "System.IterationPath": "Alpha Team\\Sprint 12",
        "System.AreaPath": "Alpha Team\\Auth",
        "System.Tags": "backend; security; backend",
        "Microsoft.VSTS.Common.Priority": 1,
        "Microsoft.VSTS.Scheduling.TargetDate": "2026-03-19T22:00:00Z",
        "Microsoft.VSTS.Common.StateChangeDate": "2026-03-18T09:00:00Z",
      }),
      2: item("Write docs", { "System.State": "New", "Microsoft.VSTS.Common.Priority": 4 }),
    });
    await runWithTimeZone("Africa/Cairo", () =>
      connectAndSyncAzureDevOps({ ...CONNECTION, targetProjectId: project.id }),
    );

    const [wiqlUrl, wiqlInit] = callsEndingWith(fetched, "/wiql")[0];
    expect(wiqlUrl.href).toBe("https://dev.azure.com/Contoso/Alpha%20Team/_apis/wit/wiql?$top=200&api-version=7.1");
    expect(String(wiqlInit.body)).toContain("[System.State] NOT IN ('Closed', 'Removed')");
    expect(callsEndingWith(fetched, "/workitemsbatch")[0][0].href).toBe(
      "https://dev.azure.com/Contoso/_apis/wit/workitemsbatch?api-version=7.1",
    );

    const first = await taskTitled("Fix login");
    expect(first).toMatchObject({
      status: "in_progress",
      priority: "high",
      dueDate: "2026-03-20",
      projectId: project.id,
      tags: ["azure-devops"],
    });
    expect(await taskTitled("Write docs")).toMatchObject({ status: "todo", priority: "low", dueDate: null });
    expect((await listTaskLinks())[first.id]).toEqual({
      provider: "azure_devops",
      number: "1",
      state: "Active",
      url: "https://dev.azure.com/Contoso/Alpha%20Team/_workitems/edit/1",
      metadata: {
        workItemType: "User Story",
        iterationPath: "Alpha Team\\Sprint 12",
        areaPath: "Alpha Team\\Auth",
        tags: ["backend", "security"],
        stateColor: "#007acc",
        stateCategory: "InProgress",
        rev: 4,
        finishedAt: "2026-03-18T09:00:00.000Z",
      },
    });
  });

  it("updates without duplicating, and keeps the fields edited here", async () => {
    serve([1], { 1: item("Original") });
    await connectAndSyncAzureDevOps(CONNECTION);
    const { id } = await taskTitled("Original");
    await updateTask(id, { title: "Mine", dueDate: "2026-04-01", order: 7 });
    const db = await getDb();
    await db.update(tasks).set({ totalFocusMinutes: 25 });

    serve([1], {
      1: item("Renamed", {
        "Microsoft.VSTS.Common.Priority": 1,
        "Microsoft.VSTS.Scheduling.DueDate": "2026-05-01T12:00:00Z",
      }),
    });
    await syncAzureDevOps();
    await syncAzureDevOps();

    const all = await listTasks();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      id,
      title: "Mine",
      dueDate: "2026-04-01",
      priority: "high",
      order: 7,
      totalFocusMinutes: 25,
    });
  });

  it("refreshes linked items that are no longer open", async () => {
    const items = { 1: item("Closes"), 2: item("Disappears"), 3: item("Edited") };
    serve([1, 2, 3], items);
    await connectAndSyncAzureDevOps(CONNECTION);
    const [closes, disappears, edited] = await Promise.all(["Closes", "Disappears", "Edited"].map(taskTitled));
    await updateTask(edited.id, { status: "todo" });

    const fetched = serve([], {
      1: item("Closes", { "System.State": "Closed", "Microsoft.VSTS.Common.ClosedDate": "2026-03-10T12:00:00Z" }),
      3: item("Edited", { "System.State": "Closed" }),
    });
    await syncAzureDevOps();

    const batchCall = callsEndingWith(fetched, "/workitemsbatch")[0];
    expect(JSON.parse(String(batchCall[1].body)).ids.sort()).toEqual([1, 2, 3]);
    expect(await taskTitled("Closes")).toMatchObject({ status: "done", completedAt: "2026-03-10T12:00:00.000Z" });
    expect(await stateOf(closes.id)).toBe("Closed");
    expect(await taskTitled("Disappears")).toMatchObject({ status: "done" });
    expect(await stateOf(disappears.id)).toBe("Removed");
    expect(await taskTitled("Edited")).toMatchObject({ status: "todo", completedAt: null });
    expect(await stateOf(edited.id)).toBe("Closed");

    // Once closed/removed, subsequent syncs stop re-fetching them; re-opening via WIQL still updates in place.
    const nextFetch = serve([], {});
    await syncAzureDevOps();
    expect(callsEndingWith(nextFetch, "/workitemsbatch")).toHaveLength(0);
    expect(callsEndingWith(nextFetch, "/wiql")).toHaveLength(1);

    serve([1], { 1: item("Closes", { "System.State": "Active" }) });
    await syncAzureDevOps();
    expect(await listTasks()).toHaveLength(3);
    expect(await taskTitled("Closes")).toMatchObject({ id: closes.id, status: "in_progress", completedAt: null });
    expect(await stateOf(closes.id)).toBe("Active");
  });

  it("removes the link with its task", async () => {
    serve([1], { 1: item("Gone") });
    await connectAndSyncAzureDevOps(CONNECTION);
    await deleteTask((await taskTitled("Gone")).id);
    expect(await (await getDb()).select().from(externalLinks).all()).toEqual([]);
  });

  it("does not duplicate tasks when two syncs run together", async () => {
    serve([], {});
    await connectAndSyncAzureDevOps(CONNECTION);
    serve([1], { 1: item("Once") });
    await Promise.all([syncAzureDevOps(), syncAzureDevOps()]);
    expect(await listTasks()).toHaveLength(1);
  });

  it("keeps the working connection when a new one fails", async () => {
    serve([1], { 1: item("Kept") });
    await connectAndSyncAzureDevOps(CONNECTION);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 404 })));
    await expect(
      connectAndSyncAzureDevOps({ ...CONNECTION, project: "Beta" }),
    ).rejects.toMatchObject({ code: "adoNotFound" });
    expect((await getAzureDevOpsConfig()).config).toMatchObject({ project: "Alpha Team", pat: PAT });
    expect(await listTasks()).toHaveLength(1);
  });

  it("syncs every connected provider, and says when there is none", async () => {
    await expect(syncIntegrations()).rejects.toMatchObject({ code: "integrationsNotConfigured" });
    await expect(syncIntegrations("azure_devops")).rejects.toMatchObject({ code: "adoNotConfigured" });
    serve([1], { 1: item("All") });
    await connectAndSyncAzureDevOps(CONNECTION);
    expect(await syncIntegrations()).toMatchObject({ outlook: undefined, azureDevOps: { items: 1 } });
  });
});

describe("states, mapping, and metadata", () => {
  it("keeps syncing an excluded, linked Resolved item so it becomes done when it closes", async () => {
    serve([1], { 1: item("Fix bug", { "System.State": "Resolved" }) });
    await connectAndSyncAzureDevOps(CONNECTION);
    expect(await taskTitled("Fix bug")).toMatchObject({ status: "in_progress" });

    await saveAzureDevOpsStateSettings({ stateMap: { byName: {}, byType: {} }, excludedStates: ["Resolved"] });

    // WIQL excludes Resolved for new imports, yet linked #1 is still re-fetched and becomes done when closed.
    const fetched = serve([], {
      1: item("Fix bug", { "System.State": "Closed", "Microsoft.VSTS.Common.ClosedDate": "2026-04-01T10:00:00Z" }),
    });
    await syncAzureDevOps();
    const wiqlBody = String(callsEndingWith(fetched, "/wiql")[0][1].body);
    expect(wiqlBody).toContain("'Resolved'");
    const batchIds = JSON.parse(String(callsEndingWith(fetched, "/workitemsbatch")[0][1].body)).ids;
    expect(batchIds).toEqual([1]);
    expect(await taskTitled("Fix bug")).toMatchObject({ status: "done", completedAt: "2026-04-01T10:00:00.000Z" });
    expect(await stateOf((await taskTitled("Fix bug")).id)).toBe("Closed");
  });

  it("does not import a custom Completed state, whether finished in all types or only one type", async () => {
    const types: TypeStates = {
      Bug: [
        { name: "Active", color: "007acc", category: "InProgress" },
        { name: "Shipped", color: "339933", category: "Completed" },
        { name: "Verified", color: "339933", category: "Completed" },
      ],
      Task: [
        { name: "Active", color: "007acc", category: "InProgress" },
        { name: "Shipped", color: "339933", category: "Completed" },
        { name: "Verified", color: "ff9d00", category: "InProgress" },
      ],
    };
    const fetched = serve(
      [1, 2, 3],
      {
        1: item("Shipped bug", { "System.WorkItemType": "Bug", "System.State": "Shipped" }),
        2: item("Verified bug", { "System.WorkItemType": "Bug", "System.State": "Verified" }),
        3: item("Verified task", { "System.WorkItemType": "Task", "System.State": "Verified" }),
      },
      { types, disabledTypes: ["OldType"] },
    );
    await connectAndSyncAzureDevOps(CONNECTION);

    // Disabled types are skipped during discovery.
    expect(
      fetched.mock.calls.some(([url]) => url.pathname.includes("OldType")),
    ).toBe(false);

    // Shipped is finished in every type -> in WIQL NOT IN; Verified is mixed -> omitted from WIQL NOT IN and filtered post-fetch.
    const wiqlBody = String(callsEndingWith(fetched, "/wiql")[0][1].body);
    expect(wiqlBody).toContain("'Shipped'");
    expect(wiqlBody).not.toContain("'Verified'");

    const titles = (await listTasks()).map((task) => task.title);
    expect(titles).toEqual(["Verified task"]);
  });

  it("maps the same state name differently for two types, by category and by per-type override", async () => {
    const types: TypeStates = {
      Bug: [
        { name: "Active", color: "007acc", category: "InProgress" },
        { name: "Stage", color: "b2b2b2", category: "Proposed" },
      ],
      Task: [
        { name: "Active", color: "007acc", category: "InProgress" },
        { name: "Stage", color: "007acc", category: "InProgress" },
      ],
    };
    serve(
      [1, 2, 3, 4],
      {
        1: item("Bug stage", { "System.WorkItemType": "Bug", "System.State": "Stage" }),
        2: item("Task stage", { "System.WorkItemType": "Task", "System.State": "Stage" }),
        3: item("Bug active", { "System.WorkItemType": "Bug", "System.State": "Active" }),
        4: item("Task active", { "System.WorkItemType": "Task", "System.State": "Active" }),
      },
      { types },
    );
    await connectAndSyncAzureDevOps(CONNECTION);

    // Different categories for the same state name: Proposed -> todo, InProgress -> in_progress.
    expect(await taskTitled("Bug stage")).toMatchObject({ status: "todo" });
    expect(await taskTitled("Task stage")).toMatchObject({ status: "in_progress" });

    // Per-type override beats name override (matched case-insensitively).
    await saveAzureDevOpsStateSettings({
      stateMap: {
        byName: { active: "in_progress" },
        byType: { bug: { ACTIVE: "todo" } },
      },
      excludedStates: [],
    });
    expect(await taskTitled("Bug active")).toMatchObject({ status: "todo" });
    expect(await taskTitled("Task active")).toMatchObject({ status: "in_progress" });
  });

  it("remaps finished tasks locally, keeps locally edited statuses, and preserves true completion dates", async () => {
    serve([1, 2, 3], {
      1: item("Already active", {
        "System.State": "Active",
        "Microsoft.VSTS.Common.StateChangeDate": "2026-01-10T08:00:00Z",
      }),
      2: item("Resolved item", {
        "System.State": "Resolved",
        "Microsoft.VSTS.Common.StateChangeDate": "2026-02-05T11:30:00Z",
      }),
      3: item("Locally edited", {
        "System.State": "Resolved",
        "Microsoft.VSTS.Common.StateChangeDate": "2026-02-06T12:00:00Z",
      }),
    });
    await connectAndSyncAzureDevOps(CONNECTION);

    // Close item 1 with a real ClosedDate, and locally edit item 3's status to todo.
    const edited = await taskTitled("Locally edited");
    await updateTask(edited.id, { status: "todo" });

    serve([], {
      1: item("Already active", {
        "System.State": "Closed",
        "Microsoft.VSTS.Common.ClosedDate": "2026-01-15T15:00:00Z",
      }),
      2: item("Resolved item", {
        "System.State": "Resolved",
        "Microsoft.VSTS.Common.StateChangeDate": "2026-02-05T11:30:00Z",
      }),
      3: item("Locally edited", {
        "System.State": "Resolved",
        "Microsoft.VSTS.Common.StateChangeDate": "2026-02-06T12:00:00Z",
      }),
    });
    await syncAzureDevOps();
    expect(await taskTitled("Already active")).toMatchObject({
      status: "done",
      completedAt: "2026-01-15T15:00:00.000Z",
    });

    // Save mapping via API route (no network fetch to ADO).
    const noFetch = vi.fn(() => {
      throw new Error("should not call ADO");
    });
    vi.stubGlobal("fetch", noFetch);

    const response = await patchIntegrationSettings(
      new Request("http://localhost/api/integrations/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          azureDevOpsStates: {
            stateMap: { byName: { Closed: "in_progress", Resolved: "done" }, byType: {} },
            excludedStates: [],
          },
        }),
      }),
      { params: Promise.resolve({}) },
    );
    expect(response.status).toBe(200);
    expect(noFetch).not.toHaveBeenCalled();

    // Finished item #1 was remapped to in_progress; #2 became done with its real StateChangeDate; #3 kept local todo.
    expect(await taskTitled("Already active")).toMatchObject({ status: "in_progress", completedAt: null });
    expect(await taskTitled("Resolved item")).toMatchObject({
      status: "done",
      completedAt: "2026-02-05T11:30:00.000Z",
    });
    expect(await taskTitled("Locally edited")).toMatchObject({ status: "todo", completedAt: null });

    // Remapping Closed back to done restores its true completion date from metadata.
    await saveAzureDevOpsStateSettings({
      stateMap: { byName: { Resolved: "done" }, byType: {} },
      excludedStates: [],
    });
    expect(await taskTitled("Already active")).toMatchObject({
      status: "done",
      completedAt: "2026-01-15T15:00:00.000Z",
    });

    // Never replaces an existing completedAt on a subsequent sync.
    serve([], {
      1: item("Already active", {
        "System.State": "Closed",
        "Microsoft.VSTS.Common.ClosedDate": "2026-06-01T00:00:00Z",
      }),
    });
    // Force a re-fetch by reopening or checking #2 (still Resolved -> done with existing completedAt).
    await syncAzureDevOps();
    expect(await taskTitled("Resolved item")).toMatchObject({ completedAt: "2026-02-05T11:30:00.000Z" });
  });

  it("backfills finished links with null metadata once without marking missing items Removed", async () => {
    serve([1, 2], { 1: item("Vanished closed"), 2: item("Returned closed") });
    await connectAndSyncAzureDevOps(CONNECTION);
    serve([], {
      1: item("Vanished closed", { "System.State": "Closed", "Microsoft.VSTS.Common.ClosedDate": "2026-01-01T00:00:00Z" }),
      2: item("Returned closed", { "System.State": "Closed", "Microsoft.VSTS.Common.ClosedDate": "2026-01-02T00:00:00Z" }),
    });
    await syncAzureDevOps();

    // Simulate pre-0010 rows where externalMetadata is null.
    const db = await getDb();
    await db.update(externalLinks).set({ externalMetadata: null }).run();

    // #1 is missing (returns null from batch), #2 is returned with metadata.
    const fetched = serve([], {
      2: item("Returned closed", {
        _rev: 9,
        "System.State": "Closed",
        "System.IterationPath": "Alpha Team\\Sprint 1",
        "Microsoft.VSTS.Common.ClosedDate": "2026-01-02T00:00:00Z",
      }),
    });
    await syncAzureDevOps();
    const batchIds = JSON.parse(String(callsEndingWith(fetched, "/workitemsbatch")[0][1].body)).ids.sort();
    expect(batchIds).toEqual([1, 2]);

    const t1 = await taskTitled("Vanished closed");
    const t2 = await taskTitled("Returned closed");
    const links = await listTaskLinks();
    expect(links[t1.id]).toMatchObject({ state: "Closed", metadata: {} });
    expect(links[t2.id]).toMatchObject({
      state: "Closed",
      metadata: { workItemType: "User Story", iterationPath: "Alpha Team\\Sprint 1", rev: 9 },
    });

    // Next sync does not re-fetch either finished link because neither has null metadata anymore.
    const nextFetch = serve([], {});
    await syncAzureDevOps();
    expect(callsEndingWith(nextFetch, "/workitemsbatch")).toHaveLength(0);
  });

  it("does not let an older rev overwrite a newer one", async () => {
    serve([1], { 1: item("Newer title", { _rev: 5, "System.State": "Resolved" }) });
    await connectAndSyncAzureDevOps(CONNECTION);
    const t1 = await taskTitled("Newer title");
    expect((await listTaskLinks())[t1.id]?.metadata?.rev).toBe(5);

    // Incoming stale rev 3 must be skipped atomically in SQL.
    serve([1], { 1: item("Stale title", { _rev: 3, "System.State": "Active" }) });
    await syncAzureDevOps();
    expect(await taskTitled("Newer title")).toBeDefined();
    expect((await listTaskLinks())[t1.id]).toMatchObject({ state: "Resolved", metadata: { rev: 5 } });

    // Incoming rev 6 overwrites cleanly.
    serve([1], { 1: item("Updated title", { _rev: 6, "System.State": "Active" }) });
    await syncAzureDevOps();
    expect(await taskTitled("Updated title")).toBeDefined();
    expect((await listTaskLinks())[t1.id]).toMatchObject({ state: "Active", metadata: { rev: 6 } });
  });

  it("still syncs when discovery fails, except on a refused token, and reuses cached states for 24h", async () => {
    // Discovery fails on connect -> falls back to name-based rules and still syncs.
    serve([1], { 1: item("Fallback item", { "System.State": "New" }) }, { types: "fail" });
    await connectAndSyncAzureDevOps(CONNECTION);
    expect(await taskTitled("Fallback item")).toMatchObject({ status: "todo" });

    // Discovery fails with 401 -> fails sync with adoAuthFailed.
    serve([], {}, { types: "auth-fail" });
    await expect(syncAzureDevOps()).rejects.toMatchObject({ code: "adoAuthFailed" });

    // Connect succeeds with discovery -> next sync within 24h reuses cached states without calling discovery.
    const connectFetch = serve([1], { 1: item("Fallback item") });
    await connectAndSyncAzureDevOps(CONNECTION);
    expect(callsEndingWith(connectFetch, "/workitemtypes")).toHaveLength(1);

    const syncFetch = serve([1], { 1: item("Fallback item") });
    await syncAzureDevOps();
    expect(callsEndingWith(syncFetch, "/workitemtypes")).toHaveLength(0);

    // Expire cache (>24h) -> discovery fails -> reuses previously saved states cleanly.
    const db = await getDb();
    const row = await db.select().from(settings).where(eq(settings.key, ADO_CONNECTION_KEYS.knownStates)).get();
    const expired = { ...JSON.parse(row!.value), fetchedAt: "2020-01-01T00:00:00.000Z" };
    await db
      .update(settings)
      .set({ value: JSON.stringify(expired) })
      .where(eq(settings.key, ADO_CONNECTION_KEYS.knownStates))
      .run();

    const fallbackFetch = serve([1], { 1: item("Fallback item") }, { types: "fail" });
    await syncAzureDevOps();
    expect(callsEndingWith(fallbackFetch, "/workitemtypes")).toHaveLength(1);
    expect((await getPublicIntegrationSettings()).azureDevOps.knownStates.length).toBeGreaterThan(0);
  });

  it("dates a deleted item by when it went away, not by its last state change", async () => {
    serve([1], { 1: item("Deleted", { "Microsoft.VSTS.Common.StateChangeDate": "2026-01-10T08:00:00Z" }) });
    await connectAndSyncAzureDevOps(CONNECTION);
    serve([], {});
    const { syncedAt } = await syncAzureDevOps();
    expect(await taskTitled("Deleted")).toMatchObject({ status: "done", completedAt: syncedAt });
  });

  it("reopens a finished item that comes back in an excluded state, without importing others", async () => {
    serve([1], { 1: item("Reopened") });
    await connectAndSyncAzureDevOps(CONNECTION);
    await saveAzureDevOpsStateSettings({ stateMap: { byName: {}, byType: {} }, excludedStates: ["Resolved"] });
    serve([], { 1: item("Reopened", { "System.State": "Closed" }) });
    await syncAzureDevOps();
    expect(await taskTitled("Reopened")).toMatchObject({ status: "done" });

    const resolved = {
      1: item("Reopened", { "System.State": "Resolved" }),
      2: item("Not linked", { "System.State": "Resolved" }),
    };
    const answer = serve([], resolved);
    // More items wait in the excluded state than one query returns, so only a query that names #1 finds it.
    const others = Array.from({ length: 300 }, (_, index) => ({ id: index + 2 }));
    vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
      const body = String(init.body);
      if (!url.pathname.endsWith("/wiql") || !body.includes("[System.State] IN ('Resolved')")) return answer(url, init);
      const named = body.includes("[System.Id] IN (1)");
      return Response.json({ workItems: named ? [{ id: 1 }] : [...others, { id: 1 }] });
    });
    await syncAzureDevOps();
    expect(await listTasks()).toHaveLength(1);
    expect(await taskTitled("Reopened")).toMatchObject({ status: "in_progress", completedAt: null });
  });

  it("applies a mapping saved while a sync is downloading", async () => {
    serve([1], { 1: item("Closing") });
    await connectAndSyncAzureDevOps(CONNECTION);
    const answer = serve([], { 1: item("Closing", { "System.State": "Closed" }) });
    vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
      if (url.pathname.endsWith("/workitemsbatch")) {
        await saveAzureDevOpsStateSettings({
          stateMap: { byName: { Closed: "in_progress" }, byType: {} },
          excludedStates: [],
        });
      }
      return answer(url, init);
    });
    await syncAzureDevOps();
    expect(await taskTitled("Closing")).toMatchObject({ status: "in_progress", completedAt: null });
  });

  it("keeps what a sync writes while a mapping is being saved", async () => {
    serve([1], { 1: item("Old title") });
    await connectAndSyncAzureDevOps(CONNECTION);
    serve([], { 1: item("New title", { "System.State": "Closed" }) });
    const db = await getDb();
    const batch = db.batch.bind(db);
    // The sync lands after the links were read and before the mapping is written.
    const spy = vi.spyOn(db, "batch").mockImplementationOnce((async (statements: Parameters<typeof batch>[0]) => {
      await syncAzureDevOps();
      return batch(statements);
    }) as unknown as typeof db.batch);
    try {
      await saveAzureDevOpsStateSettings({ stateMap: { byName: { Active: "todo" }, byType: {} }, excludedStates: [] });
    } finally {
      spy.mockRestore();
    }
    const [task] = await listTasks();
    expect(task).toMatchObject({ title: "New title", status: "done" });
    expect(await stateOf(task.id)).toBe("Closed");
  });

  it("ignores a state filter that no task has anymore", () => {
    const states = [{ state: "Active" }, { state: "In Review" }];
    expect(activeStateFilter("in review", states)).toBe("in review");
    expect(activeStateFilter("Resolved", states)).toBe("");
    expect(activeStateFilter("Active", [])).toBe("");
    expect(activeStateFilter("", states)).toBe("");
  });

  it("keeps the database schema and services out of browser code", () => {
    const files = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file))
      .map((file) => ({ file: file.replaceAll("\\", "/"), code: readFileSync(path.join("src", file), "utf8") }));
    const browser = files.filter(({ file, code }) => file === "lib/ado-states.ts" || /^\s*["']use client["']/.test(code));
    expect(browser.length).toBeGreaterThan(1);
    const valueImport = /^import\s+(?!type\b)[^;]*?from\s+["']@\/(?:db|services)\//m;
    expect(browser.filter(({ code }) => valueImport.test(code)).map(({ file }) => file)).toEqual([]);
  });

  it("escapes single quotes in state names inside WIQL", async () => {
    const types: TypeStates = {
      Bug: [
        { name: "Active", color: "007acc", category: "InProgress" },
        { name: "Won't Fix", color: "339933", category: "Completed" },
        { name: "QA's Hold", color: "ff9d00", category: "InProgress" },
      ],
    };
    serve([], {}, { types });
    await connectAndSyncAzureDevOps(CONNECTION);
    await saveAzureDevOpsStateSettings({ stateMap: { byName: {}, byType: {} }, excludedStates: ["QA's Hold"] });

    const fetched = serve([], {}, { types });
    await syncAzureDevOps();
    const wiqlBody = String(callsEndingWith(fetched, "/wiql")[0][1].body);
    expect(wiqlBody).toContain("'Won''t Fix'");
    expect(wiqlBody).toContain("'QA''s Hold'");
  });

  it("keeps the mapping across disconnect for the same project, and ignores it for another project", async () => {
    serve([1], { 1: item("Alpha item", { "System.State": "Active" }) });
    await connectAndSyncAzureDevOps(CONNECTION);
    await saveAzureDevOpsStateSettings({
      stateMap: { byName: { Active: "todo" }, byType: {} },
      excludedStates: ["Resolved"],
    });
    expect(await taskTitled("Alpha item")).toMatchObject({ status: "todo" });

    await disconnectAzureDevOps();
    const disconnected = await getPublicIntegrationSettings();
    expect(disconnected.azureDevOps.configured).toBe(false);
    expect(disconnected.azureDevOps.knownStates).toEqual([]);

    // Connecting to another project ignores the Alpha Team mapping and exclusions.
    const betaFetch = serve([2], { 2: item("Beta item", { "System.TeamProject": "Beta Team", "System.State": "Active" }) });
    await connectAndSyncAzureDevOps({ ...CONNECTION, project: "Beta Team" });
    expect(await taskTitled("Beta item")).toMatchObject({ status: "in_progress" });
    expect(String(callsEndingWith(betaFetch, "/wiql")[0][1].body)).not.toContain("'Resolved'");
    expect((await getPublicIntegrationSettings()).azureDevOps.stateMap).toEqual({ byName: {}, byType: {} });

    // Reconnecting to Alpha Team brings the saved mapping and exclusions back into effect.
    const alphaFetch = serve([3], { 3: item("Alpha again", { "System.State": "Active" }) });
    await connectAndSyncAzureDevOps(CONNECTION);
    expect(await taskTitled("Alpha again")).toMatchObject({ status: "todo" });
    expect(String(callsEndingWith(alphaFetch, "/wiql")[0][1].body)).toContain("'Resolved'");
    expect((await getPublicIntegrationSettings()).azureDevOps.stateMap).toEqual({
      byName: { Active: "todo" },
      byType: {},
    });
  });

  it("normalizes state colors strictly to #rrggbb", () => {
    expect(normalizeStateColor("007ACC")).toBe("#007acc");
    expect(normalizeStateColor("#ff9d00")).toBe("#ff9d00");
    expect(normalizeStateColor("red")).toBeUndefined();
    expect(normalizeStateColor("#fff")).toBeUndefined();
    expect(normalizeStateColor("ff007acc")).toBeUndefined();
    expect(normalizeStateColor(null)).toBeUndefined();
  });
});

describe("privacy and backup", () => {
  it("masks the token, supports backup round-trip and schema 9 upgrade, refuses bad colors, and clears everything", async () => {
    serve([1], {
      1: item("Secret keeper", {
        _rev: 2,
        "System.IterationPath": "Alpha Team\\Sprint 5",
        "System.Tags": "ops; urgent",
      }),
    });
    await connectAndSyncAzureDevOps(CONNECTION);
    await saveAzureDevOpsStateSettings({
      stateMap: { byName: { Active: "todo" }, byType: {} },
      excludedStates: ["Resolved"],
    });

    const shown = await getPublicIntegrationSettings();
    expect(shown.azureDevOps).toMatchObject({
      configured: true,
      serverToken: "set",
      orgUrl: ORG_URL,
      project: "Alpha Team",
    });
    expect(JSON.stringify(shown)).not.toContain(PAT);

    const backup = await exportBackup();
    expect(JSON.stringify(backup)).not.toContain(PAT);
    expect(backup.data.externalLinks).toHaveLength(1);
    await importBackup(backup);
    expect((await getAzureDevOpsConfig()).config).toMatchObject({ project: "Alpha Team" });
    const restoredLink = Object.values(await listTaskLinks())[0];
    expect(restoredLink.metadata).toMatchObject({
      workItemType: "User Story",
      iterationPath: "Alpha Team\\Sprint 5",
      tags: ["ops", "urgent"],
      stateColor: "#007acc",
      stateCategory: "InProgress",
      rev: 2,
    });

    // Upgrade from schema 10 (before 0010_external_metadata) succeeds with externalMetadata: null.
    const [link] = backup.data.externalLinks;
    const { externalMetadata: _meta, ...schema10Link } = link;
    const schema10Backup = {
      ...backup,
      schemaVersion: 10,
      data: { ...backup.data, externalLinks: [schema10Link] },
    };
    const upgraded = await upgradeBackup(schema10Backup);
    expect(upgraded.externalLinks).toMatchObject([{ externalMetadata: null }]);
    await importBackup(schema10Backup);
    expect(Object.values(await listTaskLinks())[0].metadata).toBeUndefined();

    // A backup from before the links table existed (schema 8, before 0008_external_links) leaves no link behind.
    const { externalLinks: _links, ...noLinksData } = backup.data;
    await importBackup({ ...backup, schemaVersion: 8, data: noLinksData });
    expect(await listTaskLinks()).toEqual({});

    // A hostile link URL or a bad stateColor in externalMetadata is refused.
    const hostileUrl = { ...backup.data, externalLinks: [{ ...link, externalUrl: "javascript:alert(1)" }] };
    await expect(importBackup({ ...backup, data: hostileUrl })).rejects.toThrow();

    const badColor = {
      ...backup.data,
      externalLinks: [{ ...link, externalMetadata: JSON.stringify({ stateColor: "red" }) }],
    };
    await expect(importBackup({ ...backup, data: badColor })).rejects.toThrow();

    await clearAllData();
    expect((await getAzureDevOpsConfig()).config).toBeNull();
    expect(await (await getDb()).select().from(externalLinks).all()).toEqual([]);
    expect((await (await getDb()).select().from(settings).all()).every((row) => !row.key.startsWith("integration."))).toBe(true);
  });

  it("is refused for guests, by the services and by the proxy", async () => {
    await runAsTenant("guest-1", async () => {
      await expect(syncAzureDevOps()).rejects.toThrow(GuestNotAllowedError);
      await expect(connectAndSyncAzureDevOps(CONNECTION)).rejects.toThrow(GuestNotAllowedError);
      await expect(saveAzureDevOpsStateSettings({ stateMap: { byName: {}, byType: {} }, excludedStates: [] })).rejects.toThrow(
        GuestNotAllowedError,
      );
      await expect(listTaskLinks()).rejects.toThrow(GuestNotAllowedError);
    });

    vi.stubEnv("APP_PASSWORD", "password-for-tests");
    vi.stubEnv("GUEST_MODE", "1");
    const request = new NextRequest("http://localhost/api/integrations/sync", {
      headers: { cookie: `${GUEST_COOKIE}=${createGuestSession("guest-1")}` },
    });
    expect(proxy(request).status).toBe(403);
  });
});

describe("the token on the server", () => {
  const storedSettings = async () => (await getDb()).select().from(settings).all();
  const saveLegacyToken = async () =>
    (await getDb()).insert(settings).values({ tenantId: OWNER_TENANT, key: ADO_LEGACY_PAT_KEY, value: "oldtoken0123456789" });
  const patch = (azureDevOps: object) =>
    patchIntegrationSettings(
      new Request("http://localhost/api/integrations/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ azureDevOps }),
      }),
      { params: Promise.resolve({}) },
    );

  it("is never written to the database", async () => {
    serve([1], { 1: item("Task") });
    await connectAndSyncAzureDevOps(CONNECTION);
    expect(JSON.stringify(await storedSettings())).not.toContain(PAT);
  });

  it.each([
    ["no token", "", ORG_URL, "missing", "adoServerMissing"],
    ["no address", PAT, " ", "missing", "adoServerMissing"],
    ["neither", "", "", "missing", "adoServerMissing"],
    ["a bad token", "short", ORG_URL, "invalid", "adoTokenInvalid"],
    ["a bad address", PAT, "https://evil.example/contoso", "invalid", "adoUrlInvalid"],
    ["swapped values", ORG_URL, PAT, "invalid", "adoUrlInvalid"],
  ])("makes no request with %s, and says why without the token", async (_label, pat, address, serverToken, code) => {
    serve([1], { 1: item("Task") });
    await connectAndSyncAzureDevOps(CONNECTION);
    vi.stubEnv("AZURE_DEVOPS_PAT", pat);
    vi.stubEnv("AZURE_DEVOPS_ORG_URL", address);
    const fetched = serve([1], { 1: item("Task") });

    for (const attempt of [() => syncAzureDevOps(), () => connectAndSyncAzureDevOps(CONNECTION)]) {
      const error = await attempt().catch((cause: Error) => cause);
      expect(error).toMatchObject({ code });
      expect((error as Error).message).not.toContain(PAT);
    }
    expect(fetched).not.toHaveBeenCalled();
    const shown = await getPublicIntegrationSettings();
    expect(shown.azureDevOps).toMatchObject({ configured: false, serverToken, orgUrl: null, project: "Alpha Team" });
    expect(JSON.stringify(shown)).not.toContain(PAT);
  });

  it("makes no request after the organization changed, until the project is saved again", async () => {
    serve([1], { 1: item("Task") });
    await connectAndSyncAzureDevOps(CONNECTION);
    vi.stubEnv("AZURE_DEVOPS_ORG_URL", "https://dev.azure.com/Fabrikam");
    const fetched = serve([], {});
    await expect(syncAzureDevOps()).rejects.toMatchObject({ code: "adoNotConfigured" });
    expect(fetched).not.toHaveBeenCalled();
    expect((await getPublicIntegrationSettings()).azureDevOps).toMatchObject({ configured: false, serverToken: "set" });

    await connectAndSyncAzureDevOps(CONNECTION);
    expect((await getAzureDevOpsConfig()).config).toMatchObject({ orgUrl: "https://dev.azure.com/Fabrikam" });
  });

  it("stays connected when the same organization is written in another form", async () => {
    serve([1], { 1: item("Task") });
    await connectAndSyncAzureDevOps(CONNECTION);
    vi.stubEnv("AZURE_DEVOPS_ORG_URL", "https://contoso.visualstudio.com/");
    expect((await getAzureDevOpsConfig()).config).toMatchObject({ orgUrl: "https://contoso.visualstudio.com" });
  });

  it.each([{ pat: "otherpat0123456789" }, { orgUrl: "https://dev.azure.com/Evil" }])(
    "cannot be set by a request (%o)",
    async (extra) => {
      const fetched = serve([], {});
      expect((await patch({ ...CONNECTION, ...extra })).status).toBe(400);
      expect(fetched).not.toHaveBeenCalled();
    },
  );

  it("ignores a token left in the database, and deletes it only once a sync has worked", async () => {
    serve([1], { 1: item("Task") });
    await connectAndSyncAzureDevOps(CONNECTION);
    await saveLegacyToken();
    const hasLegacy = async () => (await storedSettings()).some((row) => row.key === ADO_LEGACY_PAT_KEY);

    vi.stubEnv("AZURE_DEVOPS_PAT", "");
    await expect(syncAzureDevOps()).rejects.toMatchObject({ code: "adoServerMissing" });
    vi.stubEnv("AZURE_DEVOPS_PAT", PAT);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 401 })));
    await expect(syncAzureDevOps()).rejects.toMatchObject({ code: "adoAuthFailed" });
    expect(await hasLegacy()).toBe(true);

    serve([1], { 1: item("Task") });
    await syncAzureDevOps();
    expect(await hasLegacy()).toBe(false);
  });

  it("deletes a token left in the database on connect and on disconnect", async () => {
    await saveLegacyToken();
    serve([], {});
    await connectAndSyncAzureDevOps(CONNECTION);
    expect(JSON.stringify(await storedSettings())).not.toContain("oldtoken0123456789");
    await saveLegacyToken();
    await disconnectAzureDevOps();
    expect(JSON.stringify(await storedSettings())).not.toContain("oldtoken0123456789");
  });
});

describe("a request to Azure DevOps", () => {
  const orgUrl = "https://dev.azure.com/Contoso";

  it("reads with GET when there is no body, and respects a smaller size limit", async () => {
    const fetched = vi.fn(async (_url: URL, _init: RequestInit) => Response.json({ value: [1, 2, 3] }));
    vi.stubGlobal("fetch", fetched);
    expect(await requestAzure(`${orgUrl}/_apis/x`, { pat: PAT, orgUrl })).toEqual({ value: [1, 2, 3] });
    const init = fetched.mock.calls[0][1];
    expect(init).toMatchObject({ method: "GET", redirect: "manual", body: undefined });
    expect(init.headers).not.toHaveProperty("Content-Type");
    await expect(requestAzure(`${orgUrl}/_apis/x`, { pat: PAT, orgUrl, maxBytes: 5 })).rejects.toThrow(InvalidInputError);
  });

  it("does not send the token to another organization on a redirect", async () => {
    const fetched = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://dev.azure.com/Other/x" } }));
    vi.stubGlobal("fetch", fetched);
    await expect(requestAzure(`${orgUrl}/_apis/x`, { pat: PAT, orgUrl })).rejects.toThrow(InvalidInputError);
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});
