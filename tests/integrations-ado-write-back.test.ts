import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllData } from "@/app/api/backup/backup";
import { PATCH as patchIntegrationSettings } from "@/app/api/integrations/settings/route";
import {
  GET as getWorkItemStateRoute,
  PATCH as patchWorkItemStateRoute,
} from "@/app/api/integrations/work-items/[taskId]/state/route";
import { PATCH as patchTaskRoute } from "@/app/api/tasks/[id]/route";
import { getDb } from "@/db/client";
import { createGuestSession, GUEST_COOKIE } from "@/lib/auth";
import { runAsTenant } from "@/lib/tenant";
import { proxy } from "@/proxy";
import { GuestNotAllowedError } from "@/services/errors";
import {
  disconnectAzureDevOps,
  getPublicIntegrationSettings,
  isAzureDevOpsWriteBackEnabled,
  setAzureDevOpsWriteBackEnabled,
} from "@/services/integrations/config";
import { listTaskLinks } from "@/services/integrations/source-links";
import {
  connectAndSyncAzureDevOps,
  getWorkItemStateTransitions,
  syncAzureDevOps,
  updateWorkItemState,
} from "@/services/integrations/work-items";
import { listTasks, updateTask } from "@/services/tasks";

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
  _rev: 4,
  "System.Title": title,
  "System.State": "Active",
  "System.TeamProject": "Alpha Team",
  "System.WorkItemType": "User Story",
  ...more,
});

function serveSync(open: number[], items: Record<number, RawItem>, types: TypeStates = DEFAULT_TYPES) {
  const fetched = vi.fn(async (url: URL, init?: RequestInit) => {
    if (url.pathname.endsWith("/_apis/wit/workitemtypes")) {
      return Response.json({ value: Object.keys(types).map((name) => ({ name, isDisabled: false })) });
    }
    const statesMatch = /\/_apis\/wit\/workitemtypes\/([^/]+)\/states$/.exec(url.pathname);
    if (statesMatch) {
      return Response.json({ value: types[decodeURIComponent(statesMatch[1])] ?? [] });
    }
    if (url.pathname.endsWith("/wiql")) {
      return Response.json({ workItems: open.map((id) => ({ id })) });
    }
    const { ids } = JSON.parse(String(init?.body)) as { ids: number[] };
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

const jsonRequest = (url: string, method: "GET" | "PATCH", body?: unknown) =>
  new Request(url, {
    method,
    ...(body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });

const settingsPatch = (body: unknown) =>
  patchIntegrationSettings(jsonRequest("http://localhost/api/integrations/settings", "PATCH", body), {
    params: Promise.resolve({}),
  });

const stateGet = (taskId: string) =>
  getWorkItemStateRoute(jsonRequest(`http://localhost/api/integrations/work-items/${taskId}/state`, "GET"), {
    params: Promise.resolve({ taskId }),
  });

const statePatch = (taskId: string, body: unknown) =>
  patchWorkItemStateRoute(jsonRequest(`http://localhost/api/integrations/work-items/${taskId}/state`, "PATCH", body), {
    params: Promise.resolve({ taskId }),
  });

const workItemResponse = (id: number, raw: RawItem) => {
  const { _rev = 4, ...fields } = raw;
  return Response.json({ id, rev: _rev, fields });
};

async function connectAndSeed(items: Record<number, RawItem> = { 1: item("Ship feature") }) {
  serveSync(
    Object.keys(items).map(Number),
    items,
  );
  await connectAndSyncAzureDevOps(CONNECTION);
  await setAzureDevOpsWriteBackEnabled(true);
  const all = await listTasks();
  return all[0]!;
}

beforeAll(() => {
  process.env.LIFEOS_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "lifeos-ado-wb-")), "test.db");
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

describe("write-back opt-in setting", () => {
  it("defaults to off, refuses enabling when disconnected, enforces strict PATCH body, and resets on connect and disconnect", async () => {
    expect((await getPublicIntegrationSettings()).azureDevOps.writeBackEnabled).toBe(false);
    expect(await isAzureDevOpsWriteBackEnabled()).toBe(false);

    // Refused when ADO is not connected.
    const refused = await settingsPatch({ azureDevOpsWriteBack: true });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ code: "adoNotConfigured" });

    // Connect -> still off by default.
    serveSync([1], { 1: item("Task A") });
    await connectAndSyncAzureDevOps(CONNECTION);
    expect((await getPublicIntegrationSettings()).azureDevOps.writeBackEnabled).toBe(false);

    // Rejects extra fields in the strict union member.
    expect((await settingsPatch({ azureDevOpsWriteBack: true, extra: 1 })).status).toBe(400);

    // Turn on through settings PATCH -> public settings exposes only the boolean, never the token.
    const enabled = await settingsPatch({ azureDevOpsWriteBack: true });
    expect(enabled.status).toBe(200);
    const enabledJson = await enabled.json();
    expect(enabledJson.azureDevOps.writeBackEnabled).toBe(true);
    expect(JSON.stringify(enabledJson)).not.toContain(PAT);

    // Reconnecting resets write-back to off.
    serveSync([1], { 1: item("Task A") });
    await connectAndSyncAzureDevOps(CONNECTION);
    expect((await getPublicIntegrationSettings()).azureDevOps.writeBackEnabled).toBe(false);

    // Turn on again, then disconnect -> resets to off.
    await setAzureDevOpsWriteBackEnabled(true);
    expect(await isAzureDevOpsWriteBackEnabled()).toBe(true);
    await disconnectAzureDevOps();
    expect(await isAzureDevOpsWriteBackEnabled()).toBe(false);
    expect((await getPublicIntegrationSettings()).azureDevOps.writeBackEnabled).toBe(false);
  });

  it("refuses both GET and PATCH when write-back is switched off without calling Azure DevOps", async () => {
    serveSync([1], { 1: item("Read-only task") });
    await connectAndSyncAzureDevOps(CONNECTION);
    const [task] = await listTasks();

    const fetched = vi.fn(() => {
      throw new Error("should not call ADO");
    });
    vi.stubGlobal("fetch", fetched);

    const getRes = await stateGet(task.id);
    expect(getRes.status).toBe(400);
    expect(await getRes.json()).toMatchObject({ code: "adoWriteBackDisabled" });

    const patchRes = await statePatch(task.id, { state: "Closed", expectedState: "Active" });
    expect(patchRes.status).toBe(400);
    expect(await patchRes.json()).toMatchObject({ code: "adoWriteBackDisabled" });
    expect(fetched).not.toHaveBeenCalled();
  });

  it("makes no ADO request when ticking a task done even with write-back turned on", async () => {
    const task = await connectAndSeed();
    const fetched = vi.fn(() => {
      throw new Error("ticking done must never call ADO");
    });
    vi.stubGlobal("fetch", fetched);

    await updateTask(task.id, { status: "done" });
    const res = await patchTaskRoute(
      jsonRequest(`http://localhost/api/tasks/${task.id}`, "PATCH", { status: "todo" }),
      { params: Promise.resolve({ id: task.id }) },
    );
    expect(res.status).toBe(200);
    expect(fetched).not.toHaveBeenCalled();
  });
});

describe("organization isolation and transitions GET", () => {
  it("refuses a link belonging to another organization without making any ADO request", async () => {
    serveSync([42], { 42: item("Old org task") });
    await connectAndSyncAzureDevOps(CONNECTION);
    const [oldOrgTask] = await listTasks();

    // Switch server to a different organization and reconnect.
    vi.stubEnv("AZURE_DEVOPS_ORG_URL", "https://dev.azure.com/Fabrikam");
    serveSync([], {});
    await connectAndSyncAzureDevOps(CONNECTION);
    await setAzureDevOpsWriteBackEnabled(true);

    const fetched = vi.fn(() => {
      throw new Error("must not call ADO for another org's link");
    });
    vi.stubGlobal("fetch", fetched);

    expect((await stateGet(oldOrgTask.id)).status).toBe(404);
    expect((await statePatch(oldOrgTask.id, { state: "Closed", expectedState: "Active" })).status).toBe(404);
    expect(fetched).not.toHaveBeenCalled();
  });

  it("loads transitions from the item's own project, excludes current state, and allows responses up to 10 MB", async () => {
    const task = await connectAndSeed();
    const padding = "x".repeat(2_200_000); // > 2 MB default cap, < 10 MB cap
    const fetched = vi.fn(async (url: URL) => {
      if (url.pathname === "/Contoso/_apis/wit/workitems/1") {
        return workItemResponse(1, item("Moved item", { "System.TeamProject": "Beta Project", "System.State": "Active" }));
      }
      if (url.pathname === "/Contoso/Beta%20Project/_apis/wit/workitemtypes/User%20Story") {
        return Response.json({
          name: "User Story",
          xmlForm: padding,
          transitions: {
            Active: [{ to: "Active" }, { to: "Resolved" }, { to: "Closed" }, { to: "New" }],
          },
          states: [
            { name: "New", color: "b2b2b2", category: "Proposed" },
            { name: "Active", color: "007acc", category: "InProgress" },
            { name: "Resolved", color: "ff9d00", category: "Resolved" },
            { name: "Closed", color: "339933", category: "Completed" },
          ],
        });
      }
      throw new Error(`Unexpected URL: ${url.href}`);
    });
    vi.stubGlobal("fetch", fetched);

    const res = await stateGet(task.id);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(JSON.stringify(body)).not.toContain(PAT);
    expect(body).toEqual({
      currentState: "Active",
      stateColor: "#007acc",
      stateCategory: "InProgress",
      workItemType: "User Story",
      transitions: [
        { state: "New", color: "#b2b2b2", category: "Proposed" },
        { state: "Resolved", color: "#ff9d00", category: "Resolved" },
        { state: "Closed", color: "#339933", category: "Completed" },
      ],
    });
    expect(fetched.mock.calls.some(([url]) => url.pathname === "/Contoso/Beta%20Project/_apis/wit/workitemtypes/User%20Story")).toBe(true);
  });

  it.each(["missing-transitions", "error"] as const)(
    "falls back to saved known states of that type when work item type lookup has %s",
    async (mode) => {
      const task = await connectAndSeed();
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: URL) => {
          if (url.pathname === "/Contoso/_apis/wit/workitems/1") {
            return workItemResponse(1, item("Ship feature", { "System.State": "Active" }));
          }
          if (mode === "error") return new Response("boom", { status: 500 });
          return Response.json({ name: "User Story" });
        }),
      );

      const res = await stateGet(task.id);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.currentState).toBe("Active");
      expect(body.transitions.map((t: { state: string }) => t.state)).toEqual(["New", "Resolved", "Closed", "Removed"]);
    },
  );
});

describe("state write-back sequence", () => {
  it("sends the exact JSON Patch body, content type, and no bypassRules; delivers remote title renames now and later", async () => {
    const task = await connectAndSeed({ 1: item("Original title", { _rev: 4 }) });

    const fetched = vi.fn(async (url: URL, init?: RequestInit) => {
      if (url.pathname === "/Contoso/_apis/wit/workitems/1" && init?.method === "GET") {
        return workItemResponse(1, item("Original title", { _rev: 4 }));
      }
      if (url.pathname === "/Contoso/_apis/wit/workitems/1" && init?.method === "PATCH") {
        return workItemResponse(
          1,
          item("Renamed in ADO", {
            _rev: 5,
            "System.State": "Resolved",
            "Microsoft.VSTS.Common.Priority": 1,
          }),
        );
      }
      throw new Error(`Unexpected fetch: ${init?.method} ${url.href}`);
    });
    vi.stubGlobal("fetch", fetched);

    const res = await statePatch(task.id, { state: "Resolved", expectedState: "active" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(JSON.stringify(body)).not.toContain(PAT);

    const patchCall = fetched.mock.calls.find(([, init]) => init?.method === "PATCH")!;
    const [patchUrl, patchInit] = patchCall;
    expect(patchUrl.href).toBe("https://dev.azure.com/Contoso/_apis/wit/workitems/1?api-version=7.1");
    expect(patchUrl.href.toLowerCase()).not.toContain("bypassrules");
    expect(String(patchInit?.body).toLowerCase()).not.toContain("bypassrules");
    expect((patchInit?.headers as Record<string, string>)["Content-Type"]).toBe("application/json-patch+json");
    expect(JSON.parse(String(patchInit?.body))).toEqual([
      { op: "test", path: "/rev", value: 4 },
      { op: "add", path: "/fields/System.State", value: "Resolved" },
    ]);

    expect(body.task).toMatchObject({ id: task.id, title: "Renamed in ADO", priority: "high", status: "in_progress" });
    expect(body.link).toMatchObject({ state: "Resolved", metadata: { rev: 5 } });

    // A later sync with another remote rename still arrives because syncedSnapshot was updated with the full item.
    serveSync([1], { 1: item("Renamed again", { _rev: 6, "System.State": "Resolved" }) });
    await syncAzureDevOps();
    expect((await listTasks())[0]?.title).toBe("Renamed again");
  });

  it("preserves a local title edit during write-back", async () => {
    const task = await connectAndSeed({ 1: item("Original title", { _rev: 4 }) });
    await updateTask(task.id, { title: "My local title" });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: URL, init?: RequestInit) => {
        if (init?.method === "GET") return workItemResponse(1, item("Original title", { _rev: 4 }));
        return workItemResponse(1, item("Renamed in ADO", { _rev: 5, "System.State": "Closed" }));
      }),
    );

    const result = await updateWorkItemState(task.id, { state: "Closed", expectedState: "Active" });
    expect(result.task).toMatchObject({ title: "My local title", status: "done" });
    expect(result.task.completedAt).not.toBeNull();
    expect(result.link).toMatchObject({ state: "Closed", metadata: { rev: 5 } });
  });

  it("creates exactly one next occurrence when a recurring task moves to a done state", async () => {
    const task = await connectAndSeed({ 1: item("Weekly report", { _rev: 2 }) });
    await updateTask(task.id, { recurrenceRule: "weekly", recurrenceInterval: 1, dueDate: "2026-04-01" });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: URL, init?: RequestInit) => {
        if (init?.method === "GET") return workItemResponse(1, item("Weekly report", { _rev: 2 }));
        return workItemResponse(1, item("Weekly report", { _rev: 3, "System.State": "Closed" }));
      }),
    );

    const result = await updateWorkItemState(task.id, { state: "Closed", expectedState: "Active" });
    expect(result.task).toMatchObject({ id: task.id, status: "done" });
    expect(result.task.completedAt).not.toBeNull();
    expect(result.nextOccurrence).toMatchObject({
      title: "Weekly report",
      status: "todo",
      dueDate: "2026-04-08",
      recurrenceRule: "weekly",
    });

    const all = await listTasks();
    expect(all).toHaveLength(2);
    expect(Object.keys(await listTaskLinks())).toEqual([task.id]);
  });

  it("stops the write and refreshes the task when the fresh item state differs from expectedState", async () => {
    const task = await connectAndSeed({ 1: item("Original", { _rev: 4, "System.State": "Active" }) });
    const fetched = vi.fn(async (_url: URL, _init?: RequestInit) =>
      workItemResponse(1, item("Changed remotely", { _rev: 5, "System.State": "Closed" })),
    );
    vi.stubGlobal("fetch", fetched);

    const res = await statePatch(task.id, { state: "Resolved", expectedState: "Active" });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "adoStateChanged" });
    // Only the fresh GET ran; no PATCH was sent.
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(fetched.mock.calls[0]?.[1]?.method).toBe("GET");
    // Local task and link were refreshed.
    expect((await listTasks())[0]).toMatchObject({ title: "Changed remotely", status: "done" });
    expect((await listTaskLinks())[task.id]).toMatchObject({ state: "Closed", metadata: { rev: 5 } });
  });

  it("applies the fresh item and succeeds without PATCH when the item already has the target state", async () => {
    const task = await connectAndSeed({ 1: item("Original", { _rev: 4, "System.State": "Active" }) });
    const fetched = vi.fn(async () =>
      workItemResponse(1, item("Fresh title", { _rev: 5, "System.State": "Active" })),
    );
    vi.stubGlobal("fetch", fetched);

    const res = await statePatch(task.id, { state: "Active", expectedState: "Active" });
    expect(res.status).toBe(200);
    expect(fetched).toHaveBeenCalledTimes(1);
    expect((await listTasks())[0]).toMatchObject({ title: "Fresh title" });
  });

  it.each([400, 409, 412])(
    "for HTTP %i on PATCH, returns adoStateChanged and refreshes when rev changed",
    async (status) => {
      const task = await connectAndSeed({ 1: item("Task", { _rev: 4 }) });
      let getCount = 0;
      const fetched = vi.fn(async (_url: URL, init?: RequestInit) => {
        if (init?.method === "PATCH") {
          return new Response(`Raw ADO secret message ${PAT}`, { status });
        }
        getCount += 1;
        return getCount === 1
          ? workItemResponse(1, item("Task", { _rev: 4, "System.State": "Active" }))
          : workItemResponse(1, item("Updated elsewhere", { _rev: 5, "System.State": "Resolved" }));
      });
      vi.stubGlobal("fetch", fetched);

      const res = await statePatch(task.id, { state: "Closed", expectedState: "Active" });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body).toMatchObject({ code: "adoStateChanged" });
      expect(JSON.stringify(body)).not.toContain("Raw ADO");
      expect(JSON.stringify(body)).not.toContain(PAT);
      expect((await listTasks())[0]?.title).toBe("Updated elsewhere");
      expect((await listTaskLinks())[task.id]).toMatchObject({ state: "Resolved", metadata: { rev: 5 } });
    },
  );

  it.each([400, 409, 412])(
    "for HTTP %i on PATCH, returns adoTransitionInvalid when rev did not change",
    async (status) => {
      const task = await connectAndSeed({ 1: item("Task", { _rev: 4 }) });
      const fetched = vi.fn(async (_url: URL, init?: RequestInit) => {
        if (init?.method === "PATCH") {
          return new Response(`TF401320 Rule Error raw detail ${PAT}`, { status });
        }
        return workItemResponse(1, item("Task", { _rev: 4, "System.State": "Active" }));
      });
      vi.stubGlobal("fetch", fetched);

      const res = await statePatch(task.id, { state: "Closed", expectedState: "Active" });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body).toMatchObject({ code: "adoTransitionInvalid" });
      expect(JSON.stringify(body)).not.toContain("TF401320");
      expect(JSON.stringify(body)).not.toContain(PAT);
    },
  );

  it.each([401, 403, 203])("returns adoWriteForbidden for a read-only token (HTTP %i) without leaking raw text", async (status) => {
    const task = await connectAndSeed({ 1: item("Task", { _rev: 4 }) });
    const fetched = vi.fn(async (_url: URL, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        return new Response(`<html>Sign in or forbidden ${PAT}</html>`, { status });
      }
      return workItemResponse(1, item("Task", { _rev: 4, "System.State": "Active" }));
    });
    vi.stubGlobal("fetch", fetched);

    const res = await statePatch(task.id, { state: "Closed", expectedState: "Active" });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toMatchObject({ code: "adoWriteForbidden" });
    expect(JSON.stringify(body)).not.toContain("Sign in");
    expect(JSON.stringify(body)).not.toContain(PAT);
  });

  it("refuses every redirect on PATCH, even within the same organization", async () => {
    const task = await connectAndSeed({ 1: item("Task", { _rev: 4 }) });
    const fetched = vi.fn(async (_url: URL, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        return new Response(null, {
          status: 302,
          headers: { location: "https://dev.azure.com/Contoso/_apis/wit/workitems/1?api-version=7.1" },
        });
      }
      return workItemResponse(1, item("Task", { _rev: 4, "System.State": "Active" }));
    });
    vi.stubGlobal("fetch", fetched);

    const res = await statePatch(task.id, { state: "Closed", expectedState: "Active" });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "adoFetchFailed" });
    // Exactly 1 GET + 1 PATCH; never followed the redirect and never retried PATCH.
    expect(fetched.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it("handles a PATCH timeout/drop: succeeds when re-read shows target state, fails with adoFetchFailed when not, never retries PATCH", async () => {
    const task = await connectAndSeed({ 1: item("Task", { _rev: 4 }) });

    // Case 1: write did NOT land before timeout -> adoFetchFailed, PATCH called only once.
    const failedFetch = vi.fn(async (_url: URL, init?: RequestInit) => {
      if (init?.method === "PATCH") throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
      return workItemResponse(1, item("Task", { _rev: 4, "System.State": "Active" }));
    });
    vi.stubGlobal("fetch", failedFetch);

    const failRes = await statePatch(task.id, { state: "Closed", expectedState: "Active" });
    expect(failRes.status).toBe(400);
    expect(await failRes.json()).toMatchObject({ code: "adoFetchFailed" });
    expect(failedFetch.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
    expect(failedFetch.mock.calls.filter(([, init]) => init?.method === "GET")).toHaveLength(2);

    // Case 2: write DID land before connection dropped -> succeeds on re-read, PATCH called only once.
    let getCount = 0;
    const landedFetch = vi.fn(async (_url: URL, init?: RequestInit) => {
      if (init?.method === "PATCH") throw new TypeError("fetch failed");
      getCount += 1;
      return getCount === 1
        ? workItemResponse(1, item("Task", { _rev: 4, "System.State": "Active" }))
        : workItemResponse(1, item("Task", { _rev: 5, "System.State": "Closed" }));
    });
    vi.stubGlobal("fetch", landedFetch);

    const okRes = await statePatch(task.id, { state: "Closed", expectedState: "Active" });
    expect(okRes.status).toBe(200);
    expect(landedFetch.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1);
    expect(landedFetch.mock.calls.filter(([, init]) => init?.method === "GET")).toHaveLength(2);
    expect((await listTasks())[0]).toMatchObject({ status: "done" });
    expect((await listTaskLinks())[task.id]).toMatchObject({ state: "Closed", metadata: { rev: 5 } });
  });

  describe.each([
    ["a server error", () => new Response("Bad gateway", { status: 502 })],
    ["an unreadable answer", () => new Response("<html>not JSON</html>", { status: 200 })],
    ["an answer without the expected fields", () => Response.json({ unexpected: true })],
    ["an answer over the size limit", () => new Response("x".repeat(2_000_001), { status: 200 })],
  ])("when the PATCH gets %s", (_name, answer) => {
    it.each([true, false])("reads the item again and never retries (change saved: %s)", async (saved) => {
      const task = await connectAndSeed({ 1: item("Task", { _rev: 4 }) });
      let patches = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_url: URL, init?: RequestInit) => {
          if (init?.method === "PATCH") {
            patches += 1;
            return answer();
          }
          return patches > 0 && saved
            ? workItemResponse(1, item("Task", { _rev: 5, "System.State": "Closed" }))
            : workItemResponse(1, item("Task", { _rev: 4, "System.State": "Active" }));
        }),
      );

      const res = await statePatch(task.id, { state: "Closed", expectedState: "Active" });
      expect(patches).toBe(1);
      if (saved) {
        expect(res.status).toBe(200);
        expect((await listTasks())[0]).toMatchObject({ status: "done" });
        expect((await listTaskLinks())[task.id]).toMatchObject({ state: "Closed", metadata: { rev: 5 } });
      } else {
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ code: "adoFetchFailed" });
        expect((await listTasks())[0]).toMatchObject({ status: "in_progress" });
      }
    });
  });

  it("reports adoWrittenLocalFailed when the task was saved but its link was not, and the next sync repairs it", async () => {
    const task = await connectAndSeed({ 1: item("Task", { _rev: 4 }) });
    const closed = item("Task", { _rev: 5, "System.State": "Closed" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: URL, init?: RequestInit) =>
        workItemResponse(1, init?.method === "PATCH" ? closed : item("Task", { _rev: 4, "System.State": "Active" })),
      ),
    );

    const db = await getDb();
    const spy = vi.spyOn(db, "batch").mockRejectedValueOnce(new Error("SQLITE_IOERR"));
    try {
      const res = await statePatch(task.id, { state: "Closed", expectedState: "Active" });
      expect(await res.json()).toMatchObject({ code: "adoWrittenLocalFailed" });
    } finally {
      spy.mockRestore();
    }
    expect((await listTasks())[0]).toMatchObject({ status: "done" });
    expect((await listTaskLinks())[task.id]).toMatchObject({ state: "Active", metadata: { rev: 4 } });

    serveSync([1], { 1: closed });
    await syncAzureDevOps();
    expect((await listTasks())[0]).toMatchObject({ status: "done" });
    expect((await listTaskLinks())[task.id]).toMatchObject({ state: "Closed", metadata: { rev: 5 } });
  });

  it("returns adoWrittenLocalFailed when ADO accepted the write but the local save fails", async () => {
    const task = await connectAndSeed({ 1: item("Task", { _rev: 4 }) });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: URL, init?: RequestInit) => {
        if (init?.method === "GET") return workItemResponse(1, item("Task", { _rev: 4, "System.State": "Active" }));
        return workItemResponse(1, item("Task", { _rev: 5, "System.State": "Resolved" }));
      }),
    );

    const db = await getDb();
    const spy = vi.spyOn(db, "batch").mockRejectedValueOnce(new Error("SQLITE_IOERR"));
    try {
      const res = await statePatch(task.id, { state: "Resolved", expectedState: "Active" });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "adoWrittenLocalFailed" });
    } finally {
      spy.mockRestore();
    }
  });
});

describe("guests", () => {
  it("refuses guests in write-back services and in the proxy", async () => {
    const task = await connectAndSeed();

    await runAsTenant("guest-1", async () => {
      await expect(isAzureDevOpsWriteBackEnabled()).rejects.toThrow(GuestNotAllowedError);
      await expect(setAzureDevOpsWriteBackEnabled(true)).rejects.toThrow(GuestNotAllowedError);
      await expect(getWorkItemStateTransitions(task.id)).rejects.toThrow(GuestNotAllowedError);
      await expect(updateWorkItemState(task.id, { state: "Closed", expectedState: "Active" })).rejects.toThrow(
        GuestNotAllowedError,
      );
    });

    vi.stubEnv("APP_PASSWORD", "password-for-tests");
    vi.stubEnv("GUEST_MODE", "1");
    const cookie = `${GUEST_COOKIE}=${createGuestSession("guest-1")}`;
    const getReq = new NextRequest(`http://localhost/api/integrations/work-items/${task.id}/state`, {
      method: "GET",
      headers: { cookie },
    });
    const patchReq = new NextRequest(`http://localhost/api/integrations/work-items/${task.id}/state`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ state: "Closed", expectedState: "Active" }),
    });
    expect(proxy(getReq).status).toBe(403);
    expect(proxy(patchReq).status).toBe(403);
  });
});
