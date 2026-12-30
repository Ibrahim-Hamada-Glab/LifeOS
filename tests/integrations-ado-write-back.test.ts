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
import { mergeRequiredFields } from "@/components/tasks/ado-required-fields-form";
import { getDb } from "@/db/client";
import { createGuestSession, GUEST_COOKIE } from "@/lib/auth";
import { runAsTenant } from "@/lib/tenant";
import { runWithTimeZone } from "@/lib/timezone";
import { proxy } from "@/proxy";
import { GuestNotAllowedError } from "@/services/errors";
import { dayOf } from "@/services/integrations/azure-devops";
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
  updateWorkItemStateSchema,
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
    expect(result.outcome).toBe("updated");
    if (result.outcome !== "updated") throw new Error("expected updated outcome");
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
    expect(result.outcome).toBe("updated");
    if (result.outcome !== "updated") throw new Error("expected updated outcome");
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

type StubFieldDef = {
  name: string;
  type: string;
  readOnly?: boolean;
  isIdentity?: boolean;
  allowedValues?: unknown[];
  failTypeLookup?: boolean;
  failOrgLookup?: boolean;
};

const ruleError400 = (
  errors: { fieldReferenceName: string; fieldStatusFlags?: string; errorMessage?: string }[],
  extra?: { message?: string; fieldReferenceName?: string | null },
) =>
  new Response(
    JSON.stringify({
      customProperties: {
        FieldReferenceName: extra?.fieldReferenceName ?? null,
        RuleValidationErrors: errors.map((entry) => ({
          errorMessage: `TF401320: Raw secret ${PAT} for ${entry.fieldReferenceName}`,
          ...entry,
        })),
      },
      message: extra?.message ?? `TF401320: Raw ADO top-level message ${PAT}`,
      typeKey: "RuleValidationException",
    }),
    { status: 400, headers: { "Content-Type": "application/json" } },
  );

function mockFieldLookups(
  url: URL,
  defs: Record<string, StubFieldDef>,
  project = "Alpha Team",
  workItemType = "User Story",
): Response | null {
  const typePrefix = `/Contoso/${encodeURIComponent(project)}/_apis/wit/workitemtypes/${encodeURIComponent(workItemType)}/fields/`;
  if (url.pathname.startsWith(typePrefix)) {
    const ref = decodeURIComponent(url.pathname.slice(typePrefix.length));
    expect(url.searchParams.get("$expand")).toBe("all");
    const def = defs[ref];
    if (!def || def.failTypeLookup) return new Response("not found", { status: 404 });
    return Response.json({
      name: def.name,
      referenceName: ref,
      ...(def.allowedValues !== undefined ? { allowedValues: def.allowedValues } : {}),
    });
  }
  const orgPrefix = "/Contoso/_apis/wit/fields/";
  if (url.pathname.startsWith(orgPrefix)) {
    const ref = decodeURIComponent(url.pathname.slice(orgPrefix.length));
    const def = defs[ref];
    if (!def || def.failOrgLookup) return new Response("not found", { status: 404 });
    return Response.json({
      name: def.name,
      referenceName: ref,
      type: def.type,
      readOnly: def.readOnly ?? false,
      isIdentity: def.isIdentity ?? false,
    });
  }
  return null;
}

describe("required fields on state change", () => {
  it("returns fields_required for one missing field and accepts the combined PATCH with exact body and order", async () => {
    const task = await connectAndSeed({ 1: item("Build API", { _rev: 4, "System.State": "New" }) });
    const defs: Record<string, StubFieldDef> = {
      "Microsoft.VSTS.Scheduling.OriginalEstimate": {
        name: "Original Estimate",
        type: "double",
      },
    };
    let patchCount = 0;
    const fetched = vi.fn(async (url: URL, init?: RequestInit) => {
      const lookup = mockFieldLookups(url, defs);
      if (lookup) return lookup;

      if (url.pathname === "/Contoso/_apis/wit/workitems/1" && init?.method === "GET") {
        if (url.searchParams.get("fields") === "Microsoft.VSTS.Scheduling.OriginalEstimate") {
          return Response.json({ id: 1, rev: 4, fields: {} });
        }
        return workItemResponse(1, item("Build API", { _rev: 4, "System.State": "New" }));
      }
      if (url.pathname === "/Contoso/_apis/wit/workitems/1" && init?.method === "PATCH") {
        patchCount += 1;
        if (patchCount === 1) {
          return ruleError400([
            {
              fieldReferenceName: "Microsoft.VSTS.Scheduling.OriginalEstimate",
              fieldStatusFlags: "required, invalidEmpty",
            },
          ]);
        }
        return workItemResponse(1, item("Build API", { _rev: 5, "System.State": "Active" }));
      }
      throw new Error(`Unexpected fetch: ${init?.method} ${url.href}`);
    });
    vi.stubGlobal("fetch", fetched);

    // Step 1: initial PATCH gets 400 -> returns 200 fields_required with no raw ADO text or PAT.
    const first = await statePatch(task.id, { state: "Active", expectedState: "New" });
    expect(first.status).toBe(200);
    const firstBody = await first.json();
    expect(JSON.stringify(firstBody)).not.toContain("TF401320");
    expect(JSON.stringify(firstBody)).not.toContain("Raw");
    expect(JSON.stringify(firstBody)).not.toContain(PAT);
    expect(firstBody).toEqual({
      outcome: "fields_required",
      rev: 4,
      state: "Active",
      fields: [
        {
          referenceName: "Microsoft.VSTS.Scheduling.OriginalEstimate",
          name: "Original Estimate",
          kind: "number",
          problem: "required",
        },
      ],
      unsupported: [],
      url: "https://dev.azure.com/Contoso/Alpha%20Team/_workitems/edit/1",
    });

    // Step 2: submit decimal value + expectedRev -> exact combined PATCH body and order.
    const second = await statePatch(task.id, {
      state: "Active",
      expectedState: "New",
      expectedRev: 4,
      fields: [{ referenceName: "Microsoft.VSTS.Scheduling.OriginalEstimate", value: 3.5 }],
    });
    expect(second.status).toBe(200);
    const secondBody = await second.json();
    expect(secondBody.outcome).toBe("updated");
    expect(secondBody.link).toMatchObject({ state: "Active", metadata: { rev: 5 } });
    expect(JSON.stringify(secondBody)).not.toContain(PAT);

    const patchCalls = fetched.mock.calls.filter(([, init]) => init?.method === "PATCH");
    expect(patchCalls).toHaveLength(2);
    const [secondPatchUrl, secondPatchInit] = patchCalls[1]!;
    expect(secondPatchUrl.href.toLowerCase()).not.toContain("bypassrules");
    expect((secondPatchInit?.headers as Record<string, string>)["Content-Type"]).toBe("application/json-patch+json");
    expect(JSON.parse(String(secondPatchInit?.body))).toEqual([
      { op: "test", path: "/rev", value: 4 },
      { op: "add", path: "/fields/Microsoft.VSTS.Scheduling.OriginalEstimate", value: 3.5 },
      { op: "add", path: "/fields/System.State", value: "Active" },
    ]);
  });

  it("handles multiple fields of every fillable kind, prefills current values, and round-trips dates via dayOf across timezones", async () => {
    const task = await connectAndSeed({
      1: item("Multi-field", { _rev: 7, "System.State": "New", "System.TeamProject": "Beta Project" }),
    });
    const defs: Record<string, StubFieldDef> = {
      "Custom.Estimate": { name: "Estimate", type: "double" },
      "Custom.StoryPoints": { name: "Story Points", type: "integer" },
      "Custom.OwnerNote": { name: "Owner Note", type: "string" },
      "Custom.TargetDay": { name: "Target Day", type: "dateTime" },
      "Custom.Tier": { name: "Tier", type: "string", allowedValues: ["Standard", "Priority"] },
      "Custom.SeverityNum": { name: "Severity", type: "integer", allowedValues: [1, 2, 3] },
    };

    let patchCount = 0;
    let capturedPatchBody: Array<{ op: string; path: string; value: unknown }> = [];
    const fetched = vi.fn(async (url: URL, init?: RequestInit) => {
      const lookup = mockFieldLookups(url, defs, "Beta Project");
      if (lookup) return lookup;

      if (url.pathname === "/Contoso/_apis/wit/workitems/1" && init?.method === "GET") {
        if (url.searchParams.get("fields")?.includes("Custom.Estimate")) {
          return Response.json({
            id: 1,
            rev: 7,
            fields: {
              "Custom.Estimate": 2.25,
              "Custom.StoryPoints": null,
              "Custom.OwnerNote": "Existing note",
              "Custom.TargetDay": "2026-06-20T07:00:00.000Z", // 2026-06-20 00:00 in America/Los_Angeles (PDT)
              "Custom.Tier": "InvalidLegacy",
              "Custom.SeverityNum": 2,
            },
          });
        }
        return workItemResponse(
          1,
          item("Multi-field", { _rev: 7, "System.State": "New", "System.TeamProject": "Beta Project" }),
        );
      }
      if (url.pathname === "/Contoso/_apis/wit/workitems/1" && init?.method === "PATCH") {
        patchCount += 1;
        if (patchCount === 1) {
          return ruleError400([
            { fieldReferenceName: "Custom.Estimate", fieldStatusFlags: "required" },
            { fieldReferenceName: "Custom.StoryPoints", fieldStatusFlags: "required, invalidEmpty" },
            { fieldReferenceName: "Custom.OwnerNote", fieldStatusFlags: "required" },
            { fieldReferenceName: "Custom.TargetDay", fieldStatusFlags: "required" },
            { fieldReferenceName: "Custom.Tier", fieldStatusFlags: "hasValues, limitedToValues, invalidListValue" },
            { fieldReferenceName: "Custom.SeverityNum", fieldStatusFlags: "hasValues, limitedToValues" },
          ]);
        }
        capturedPatchBody = JSON.parse(String(init.body));
        return workItemResponse(
          1,
          item("Multi-field", { _rev: 8, "System.State": "Active", "System.TeamProject": "Beta Project" }),
        );
      }
      throw new Error(`Unexpected fetch: ${init?.method} ${url.href}`);
    });
    vi.stubGlobal("fetch", fetched);

    // Run in America/Los_Angeles (UTC-7 in June) to verify timezone-safe date round-trip.
    await runWithTimeZone("America/Los_Angeles", async () => {
      const first = await updateWorkItemState(task.id, { state: "Active", expectedState: "New" });
      expect(first).toEqual({
        outcome: "fields_required",
        rev: 7,
        state: "Active",
        url: "https://dev.azure.com/Contoso/Beta%20Project/_workitems/edit/1",
        unsupported: [],
        fields: [
          { referenceName: "Custom.Estimate", name: "Estimate", kind: "number", currentValue: 2.25, problem: "invalid" },
          { referenceName: "Custom.StoryPoints", name: "Story Points", kind: "number", problem: "required" },
          {
            referenceName: "Custom.OwnerNote",
            name: "Owner Note",
            kind: "text",
            currentValue: "Existing note",
            problem: "invalid",
          },
          {
            referenceName: "Custom.TargetDay",
            name: "Target Day",
            kind: "date",
            currentValue: "2026-06-20",
            problem: "invalid",
          },
          {
            referenceName: "Custom.Tier",
            name: "Tier",
            kind: "list",
            allowedValues: ["Standard", "Priority"],
            currentValue: "InvalidLegacy",
            problem: "invalid",
          },
          {
            referenceName: "Custom.SeverityNum",
            name: "Severity",
            kind: "list",
            allowedValues: [1, 2, 3],
            currentValue: 2,
            problem: "invalid",
          },
        ],
      });

      const second = await updateWorkItemState(task.id, {
        state: "Active",
        expectedState: "New",
        expectedRev: 7,
        fields: [
          { referenceName: "Custom.Estimate", value: 4.75 },
          { referenceName: "Custom.StoryPoints", value: 8 },
          { referenceName: "Custom.OwnerNote", value: "Ready to start" },
          { referenceName: "Custom.TargetDay", value: "2026-07-04" },
          { referenceName: "Custom.Tier", value: "Priority" },
          { referenceName: "Custom.SeverityNum", value: 3 },
        ],
      });
      expect(second.outcome).toBe("updated");
      expect(capturedPatchBody[0]).toEqual({ op: "test", path: "/rev", value: 7 });
      expect(capturedPatchBody[1]).toEqual({ op: "add", path: "/fields/Custom.Estimate", value: 4.75 });
      expect(capturedPatchBody[2]).toEqual({ op: "add", path: "/fields/Custom.StoryPoints", value: 8 });
      expect(capturedPatchBody[3]).toEqual({ op: "add", path: "/fields/Custom.OwnerNote", value: "Ready to start" });
      expect(capturedPatchBody[4]?.op).toBe("add");
      expect(capturedPatchBody[4]?.path).toBe("/fields/Custom.TargetDay");
      expect(dayOf(capturedPatchBody[4]?.value)).toBe("2026-07-04");
      expect(capturedPatchBody[5]).toEqual({ op: "add", path: "/fields/Custom.Tier", value: "Priority" });
      expect(capturedPatchBody[6]).toEqual({ op: "add", path: "/fields/Custom.SeverityNum", value: 3 });
      expect(capturedPatchBody[7]).toEqual({ op: "add", path: "/fields/System.State", value: "Active" });
    });

    // Also verify date round-trip in a positive extreme timezone (Pacific/Auckland, UTC+12/+13).
    await runWithTimeZone("Pacific/Auckland", async () => {
      patchCount = 1;
      const res = await updateWorkItemState(task.id, {
        state: "Active",
        expectedState: "New",
        expectedRev: 7,
        fields: [{ referenceName: "Custom.TargetDay", value: "2026-01-15" }],
      });
      expect(res.outcome).toBe("updated");
      expect(dayOf(capturedPatchBody[1]?.value)).toBe("2026-01-15");
    });
  });

  it("supports a second refusal returning a new fields_required answer", async () => {
    const task = await connectAndSeed({ 1: item("Two-step", { _rev: 4, "System.State": "New" }) });
    const defs: Record<string, StubFieldDef> = {
      "Custom.Estimate": { name: "Estimate", type: "double" },
      "Custom.ReasonCode": { name: "Reason Code", type: "string" },
    };
    let patchCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL, init?: RequestInit) => {
        const lookup = mockFieldLookups(url, defs);
        if (lookup) return lookup;

        if (url.pathname === "/Contoso/_apis/wit/workitems/1" && init?.method === "GET") {
          if (!url.searchParams.get("fields")?.includes("System.Title")) {
            return Response.json({ id: 1, rev: 4, fields: {} });
          }
          return workItemResponse(1, item("Two-step", { _rev: 4, "System.State": "New" }));
        }
        if (url.pathname === "/Contoso/_apis/wit/workitems/1" && init?.method === "PATCH") {
          patchCount += 1;
          if (patchCount === 1) {
            return ruleError400([{ fieldReferenceName: "Custom.Estimate", fieldStatusFlags: "required, invalidEmpty" }]);
          }
          if (patchCount === 2) {
            return ruleError400([
              { fieldReferenceName: "Custom.Estimate", fieldStatusFlags: "required" },
              { fieldReferenceName: "Custom.ReasonCode", fieldStatusFlags: "required, invalidEmpty" },
            ]);
          }
          return workItemResponse(1, item("Two-step", { _rev: 5, "System.State": "Active" }));
        }
        throw new Error(`Unexpected fetch: ${init?.method} ${url.href}`);
      }),
    );

    const first = await statePatch(task.id, { state: "Active", expectedState: "New" });
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({
      outcome: "fields_required",
      fields: [{ referenceName: "Custom.Estimate", problem: "required" }],
    });

    // Second refusal: Estimate was sent so its problem becomes "invalid", while ReasonCode is "required".
    const second = await statePatch(task.id, {
      state: "Active",
      expectedState: "New",
      expectedRev: 4,
      fields: [{ referenceName: "Custom.Estimate", value: -5 }],
    });
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({
      outcome: "fields_required",
      rev: 4,
      state: "Active",
      fields: [
        { referenceName: "Custom.Estimate", name: "Estimate", kind: "number", problem: "invalid" },
        { referenceName: "Custom.ReasonCode", name: "Reason Code", kind: "text", problem: "required" },
      ],
      unsupported: [],
      url: "https://dev.azure.com/Contoso/Alpha%20Team/_workitems/edit/1",
    });

    // Third attempt with both values succeeds.
    const third = await statePatch(task.id, {
      state: "Active",
      expectedState: "New",
      expectedRev: 4,
      fields: [
        { referenceName: "Custom.Estimate", value: 4 },
        { referenceName: "Custom.ReasonCode", value: "Planned" },
      ],
    });
    expect(third.status).toBe(200);
    expect(await third.json()).toMatchObject({ outcome: "updated" });
  });

  it("falls back to customProperties.FieldReferenceName when RuleValidationErrors is missing and caps at 10 distinct fields", async () => {
    const task = await connectAndSeed({ 1: item("Fallback & cap", { _rev: 4, "System.State": "New" }) });
    const defs: Record<string, StubFieldDef> = {};
    for (let i = 1; i <= 12; i += 1) {
      defs[`Custom.Field${i}`] = { name: `Field ${i}`, type: "string" };
    }
    let mode: "single-fallback" | "twelve" = "single-fallback";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL, init?: RequestInit) => {
        const lookup = mockFieldLookups(url, defs);
        if (lookup) return lookup;

        if (url.pathname === "/Contoso/_apis/wit/workitems/1" && init?.method === "GET") {
          return !url.searchParams.get("fields")?.includes("System.Title")
            ? Response.json({ id: 1, rev: 4, fields: {} })
            : workItemResponse(1, item("Fallback & cap", { _rev: 4, "System.State": "New" }));
        }
        if (mode === "single-fallback") {
          return new Response(
            JSON.stringify({
              customProperties: { FieldReferenceName: "Custom.Field1" },
              message: `TF401320 secret ${PAT}`,
            }),
            { status: 400 },
          );
        }
        return ruleError400(
          Array.from({ length: 12 }, (_, idx) => ({
            fieldReferenceName: `Custom.Field${idx + 1}`,
            fieldStatusFlags: "required, invalidEmpty",
          })),
        );
      }),
    );

    const singleRes = await statePatch(task.id, { state: "Active", expectedState: "New" });
    expect(singleRes.status).toBe(200);
    expect(await singleRes.json()).toMatchObject({
      outcome: "fields_required",
      fields: [{ referenceName: "Custom.Field1", name: "Field 1", kind: "text", problem: "required" }],
    });

    mode = "twelve";
    const twelveRes = await statePatch(task.id, { state: "Active", expectedState: "New" });
    expect(twelveRes.status).toBe(200);
    const twelveBody = await twelveRes.json();
    expect(twelveBody.outcome).toBe("fields_required");
    expect(twelveBody.fields).toHaveLength(10);
    expect(twelveBody.fields.map((f: { referenceName: string }) => f.referenceName)).toEqual(
      Array.from({ length: 10 }, (_, idx) => `Custom.Field${idx + 1}`),
    );
  });

  it("classifies unsupported kinds, System.*, identity, readOnly, limitedToValues without usable allowedValues, and lookup failures as unsupported", async () => {
    const task = await connectAndSeed({ 1: item("Unsupported mix", { _rev: 4, "System.State": "New" }) });
    const defs: Record<string, StubFieldDef> = {
      "System.AssignedTo": { name: "Assigned To", type: "identity", isIdentity: true },
      "Custom.Reviewer": { name: "Reviewer", type: "string", isIdentity: true },
      "Custom.Computed": { name: "Computed", type: "integer", readOnly: true },
      "Custom.Body": { name: "Body", type: "html" },
      "Custom.Plain": { name: "Plain", type: "plainText" },
      "Custom.Audit": { name: "Audit", type: "history" },
      "Custom.Flag": { name: "Flag", type: "boolean" },
      "Custom.Weird": { name: "Weird", type: "treePath" },
      "Custom.RestrictedEmpty": { name: "Restricted Empty", type: "string" },
      "Custom.TooManyAllowed": {
        name: "Too Many",
        type: "string",
        allowedValues: Array.from({ length: 501 }, (_, i) => `v${i}`),
      },
    };
    const errors = [
      { fieldReferenceName: "System.AssignedTo", fieldStatusFlags: "required, invalidEmpty" },
      { fieldReferenceName: "Custom.Reviewer", fieldStatusFlags: "required, invalidEmpty" },
      { fieldReferenceName: "Custom.Computed", fieldStatusFlags: "required, invalidEmpty" },
      { fieldReferenceName: "Custom.Body", fieldStatusFlags: "required, invalidEmpty" },
      { fieldReferenceName: "Custom.Plain", fieldStatusFlags: "required, invalidEmpty" },
      { fieldReferenceName: "Custom.Audit", fieldStatusFlags: "required, invalidEmpty" },
      { fieldReferenceName: "Custom.Flag", fieldStatusFlags: "required, invalidEmpty" },
      { fieldReferenceName: "Custom.Weird", fieldStatusFlags: "required, invalidEmpty" },
      { fieldReferenceName: "Custom.RestrictedEmpty", fieldStatusFlags: "required, limitedToValues" },
      { fieldReferenceName: "Custom.TooManyAllowed", fieldStatusFlags: "required, limitedToValues" },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL, init?: RequestInit) => {
        const lookup = mockFieldLookups(url, defs);
        if (lookup) return lookup;
        if (init?.method === "GET") {
          return !url.searchParams.get("fields")?.includes("System.Title")
            ? Response.json({ id: 1, rev: 4, fields: {} })
            : workItemResponse(1, item("Unsupported mix", { _rev: 4, "System.State": "New" }));
        }
        return ruleError400(errors);
      }),
    );

    const res = await statePatch(task.id, { state: "Active", expectedState: "New" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      outcome: "fields_required",
      rev: 4,
      state: "Active",
      fields: [],
      unsupported: [
        { referenceName: "System.AssignedTo", name: "Assigned To" },
        { referenceName: "Custom.Reviewer", name: "Reviewer" },
        { referenceName: "Custom.Computed", name: "Computed" },
        { referenceName: "Custom.Body", name: "Body" },
        { referenceName: "Custom.Plain", name: "Plain" },
        { referenceName: "Custom.Audit", name: "Audit" },
        { referenceName: "Custom.Flag", name: "Flag" },
        { referenceName: "Custom.Weird", name: "Weird" },
        { referenceName: "Custom.RestrictedEmpty", name: "Restricted Empty" },
        { referenceName: "Custom.TooManyAllowed", name: "Too Many" },
      ],
      url: "https://dev.azure.com/Contoso/Alpha%20Team/_workitems/edit/1",
    });
  });

  it("handles field definition lookup failures of unknown fields on both refusal path (unsupported) and submit path (adoFetchFailed, no PATCH)", async () => {
    const task = await connectAndSeed({ 1: item("Lookup fail", { _rev: 4, "System.State": "New" }) });
    const defs: Record<string, StubFieldDef> = {
      "Custom.NoType": { name: "No Type", type: "string", failTypeLookup: true },
      "Custom.NoOrg": { name: "No Org", type: "string", failOrgLookup: true },
      "Custom.BothFail": { name: "Both Fail", type: "string", failTypeLookup: true, failOrgLookup: true },
    };

    const fetched = vi.fn(async (url: URL, init?: RequestInit) => {
      const lookup = mockFieldLookups(url, defs);
      if (lookup) return lookup;
      if (init?.method === "GET") {
        return !url.searchParams.get("fields")?.includes("System.Title")
          ? Response.json({ id: 1, rev: 4, fields: {} })
          : workItemResponse(1, item("Lookup fail", { _rev: 4, "System.State": "New" }));
      }
      return ruleError400([
        { fieldReferenceName: "Custom.NoType", fieldStatusFlags: "required" },
        { fieldReferenceName: "Custom.NoOrg", fieldStatusFlags: "required" },
        { fieldReferenceName: "Custom.BothFail", fieldStatusFlags: "required" },
      ]);
    });
    vi.stubGlobal("fetch", fetched);

    // Refusal path -> all three become unsupported; BothFail falls back to referenceName.
    const refusal = await statePatch(task.id, { state: "Active", expectedState: "New" });
    expect(refusal.status).toBe(200);
    expect(await refusal.json()).toMatchObject({
      outcome: "fields_required",
      fields: [],
      unsupported: [
        { referenceName: "Custom.NoType", name: "No Type" },
        { referenceName: "Custom.NoOrg", name: "No Org" },
        { referenceName: "Custom.BothFail", name: "Custom.BothFail" },
      ],
    });

    // Submit path -> lookup failure fails with adoFetchFailed and sends NO PATCH.
    fetched.mockClear();
    const submitNoType = await statePatch(task.id, {
      state: "Active",
      expectedState: "New",
      expectedRev: 4,
      fields: [{ referenceName: "Custom.NoType", value: "hello" }],
    });
    expect(submitNoType.status).toBe(400);
    expect(await submitNoType.json()).toMatchObject({ code: "adoFetchFailed" });
    expect(fetched.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(0);

    fetched.mockClear();
    const submitNoOrg = await statePatch(task.id, {
      state: "Active",
      expectedState: "New",
      expectedRev: 4,
      fields: [{ referenceName: "Custom.NoOrg", value: "hello" }],
    });
    expect(submitNoOrg.status).toBe(400);
    expect(await submitNoOrg.json()).toMatchObject({ code: "adoFetchFailed" });
    expect(fetched.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(0);
  });

  describe.each(["type", "organization"] as const)("when the %s field lookup fails for a moment", (lookupKind) => {
    it.each([
      ["a server error", async () => new Response("busy", { status: 503 })],
      ["too many requests", async () => new Response("slow down", { status: 429 })],
      ["a timeout", async () => Promise.reject(new DOMException("timed out", "TimeoutError"))],
    ])("answers adoFetchFailed for %s, and the form appears on the next try", async (_name, failure) => {
      const task = await connectAndSeed({ 1: item("Busy server", { _rev: 4, "System.State": "New" }) });
      const defs: Record<string, StubFieldDef> = { "Custom.Estimate": { name: "Estimate", type: "double" } };
      const failingPath =
        lookupKind === "type" ? "/workitemtypes/User%20Story/fields/Custom.Estimate" : "/Contoso/_apis/wit/fields/Custom.Estimate";
      let busy = true;
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: URL, init?: RequestInit) => {
          if (busy && url.pathname.endsWith(failingPath)) return failure();
          const lookup = mockFieldLookups(url, defs);
          if (lookup) return lookup;
          if (init?.method === "PATCH") {
            return ruleError400([{ fieldReferenceName: "Custom.Estimate", fieldStatusFlags: "required, invalidEmpty" }]);
          }
          return url.searchParams.get("fields") === "Custom.Estimate"
            ? Response.json({ id: 1, rev: 4, fields: {} })
            : workItemResponse(1, item("Busy server", { _rev: 4, "System.State": "New" }));
        }),
      );

      const first = await statePatch(task.id, { state: "Active", expectedState: "New" });
      expect(first.status).toBe(400);
      expect(await first.json()).toMatchObject({ code: "adoFetchFailed" });

      busy = false;
      const second = await statePatch(task.id, { state: "Active", expectedState: "New" });
      expect(await second.json()).toMatchObject({
        outcome: "fields_required",
        fields: [{ referenceName: "Custom.Estimate", kind: "number", problem: "required" }],
        unsupported: [],
      });
    });
  });

  it("refuses invalid values, unsupported kinds, System.*, identity, list mismatches, non-integers, bad dates, and non-finite numbers on submit without sending PATCH", async () => {
    const task = await connectAndSeed({ 1: item("Validate submit", { _rev: 4, "System.State": "New" }) });
    const defs: Record<string, StubFieldDef> = {
      "Custom.Double": { name: "Double", type: "double" },
      "Custom.Int": { name: "Int", type: "integer" },
      "Custom.Text": { name: "Text", type: "string" },
      "Custom.Date": { name: "Date", type: "dateTime" },
      "Custom.List": { name: "List", type: "string", allowedValues: ["Low", "High"] },
      "Custom.Html": { name: "Html", type: "html" },
      "Custom.Bool": { name: "Bool", type: "boolean" },
      "Custom.Identity": { name: "Owner", type: "string", isIdentity: true },
      "Custom.ReadOnly": { name: "ReadOnly", type: "string", readOnly: true },
    };

    const fetched = vi.fn(async (url: URL, init?: RequestInit) => {
      const lookup = mockFieldLookups(url, defs);
      if (lookup) return lookup;
      if (init?.method === "GET") {
        return workItemResponse(1, item("Validate submit", { _rev: 4, "System.State": "New" }));
      }
      throw new Error("PATCH must not be called for invalid field submissions");
    });
    vi.stubGlobal("fetch", fetched);

    const invalidCases: { label: string; field: { referenceName: string; value: string | number } }[] = [
      { label: "System.* field", field: { referenceName: "System.AssignedTo", value: "Alice" } },
      { label: "System.State field", field: { referenceName: "System.State", value: "Active" } },
      { label: "identity field", field: { referenceName: "Custom.Identity", value: "Alice" } },
      { label: "readOnly field", field: { referenceName: "Custom.ReadOnly", value: "x" } },
      { label: "html field", field: { referenceName: "Custom.Html", value: "<p>hi</p>" } },
      { label: "boolean field", field: { referenceName: "Custom.Bool", value: "true" } },
      { label: "empty text", field: { referenceName: "Custom.Text", value: "   " } },
      { label: "text over 255", field: { referenceName: "Custom.Text", value: "a".repeat(256) } },
      { label: "string for number", field: { referenceName: "Custom.Double", value: "4.5" } },
      { label: "decimal for integer", field: { referenceName: "Custom.Int", value: 2.5 } },
      { label: "invalid calendar date (Feb 29 non-leap)", field: { referenceName: "Custom.Date", value: "2026-02-29" } },
      { label: "invalid calendar date (Apr 31)", field: { referenceName: "Custom.Date", value: "2026-04-31" } },
      { label: "non-ISO date", field: { referenceName: "Custom.Date", value: "05/15/2026" } },
      { label: "list value outside allowedValues", field: { referenceName: "Custom.List", value: "Medium" } },
    ];

    for (const { label, field } of invalidCases) {
      const res = await statePatch(task.id, {
        state: "Active",
        expectedState: "New",
        expectedRev: 4,
        fields: [field],
      });
      expect(res.status, label).toBe(400);
      expect(await res.json(), label).toMatchObject({ code: "adoFieldInvalid" });
    }

    // Non-finite numbers passed directly to the service also fail with adoFieldInvalid.
    for (const badNum of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      await expect(
        updateWorkItemState(task.id, {
          state: "Active",
          expectedState: "New",
          expectedRev: 4,
          fields: [{ referenceName: "Custom.Double", value: badNum }],
        }),
      ).rejects.toMatchObject({ code: "adoFieldInvalid" });
    }

    expect(fetched.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(0);
  });

  it("returns adoTransitionInvalid when System.State is in RuleValidationErrors", async () => {
    const task = await connectAndSeed({ 1: item("Bad state", { _rev: 4, "System.State": "New" }) });
    const fetched = vi.fn(async (_url: URL, init?: RequestInit) => {
      if (init?.method === "GET") return workItemResponse(1, item("Bad state", { _rev: 4, "System.State": "New" }));
      return ruleError400([
        { fieldReferenceName: "Custom.Estimate", fieldStatusFlags: "required, invalidEmpty" },
        { fieldReferenceName: "System.State", fieldStatusFlags: "invalidListValue" },
      ]);
    });
    vi.stubGlobal("fetch", fetched);

    const res = await statePatch(task.id, { state: "Closed", expectedState: "New" });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toMatchObject({ code: "adoTransitionInvalid" });
    expect(JSON.stringify(body)).not.toContain("TF401320");
    expect(JSON.stringify(body)).not.toContain(PAT);
    // No field metadata lookups should have been called.
    expect(fetched.mock.calls.some(([url]) => url.pathname.includes("/fields/"))).toBe(false);
  });

  it.each([
    ["missing body", () => new Response(null, { status: 400 })],
    ["non-JSON body", () => new Response(`<html>Error ${PAT}</html>`, { status: 400 })],
    [
      "oversized 400 body",
      () =>
        new Response(
          JSON.stringify({
            customProperties: {
              RuleValidationErrors: [{ fieldReferenceName: "Custom.Estimate", fieldStatusFlags: "required" }],
            },
            padding: "x".repeat(210_000),
          }),
          { status: 400 },
        ),
    ],
    ["JSON without field details", () => Response.json({ message: `TF401320 ${PAT}`, customProperties: {} }, { status: 400 })],
    [
      "timed out / broken 400 body stream",
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new DOMException("The operation was aborted due to timeout", "TimeoutError"));
            },
          }),
          { status: 400 },
        ),
    ],
  ])("treats %s on 400 PATCH as definite refusal (adoTransitionInvalid, never unconfirmed)", async (_label, make400) => {
    const task = await connectAndSeed({ 1: item("Definite 400", { _rev: 4, "System.State": "New" }) });
    const fetched = vi.fn(async (_url: URL, init?: RequestInit) => {
      if (init?.method === "PATCH") return make400();
      return workItemResponse(1, item("Definite 400", { _rev: 4, "System.State": "New" }));
    });
    vi.stubGlobal("fetch", fetched);

    const res = await statePatch(task.id, { state: "Active", expectedState: "New" });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body).toMatchObject({ code: "adoTransitionInvalid" });
    expect(JSON.stringify(body)).not.toContain(PAT);
    expect(JSON.stringify(body)).not.toContain("TF401320");
  });

  it("rejects malicious reference names from ADO (adoTransitionInvalid, no lookup) and from the client (400, no ADO calls)", async () => {
    const task = await connectAndSeed({ 1: item("Safe refs", { _rev: 4, "System.State": "New" }) });
    const maliciousRefs = ["../secret", "Custom/Slash", "Custom?x=1", "Custom#frag", "Custom Space", "..", "a".repeat(129)];

    for (const badRef of maliciousRefs) {
      const fetched = vi.fn(async (_url: URL, init?: RequestInit) => {
        if (init?.method === "PATCH") {
          return ruleError400([{ fieldReferenceName: badRef, fieldStatusFlags: "required" }]);
        }
        return workItemResponse(1, item("Safe refs", { _rev: 4, "System.State": "New" }));
      });
      vi.stubGlobal("fetch", fetched);

      const adoRes = await statePatch(task.id, { state: "Active", expectedState: "New" });
      expect(adoRes.status, `ADO bad ref: ${badRef}`).toBe(400);
      expect(await adoRes.json()).toMatchObject({ code: "adoTransitionInvalid" });
      expect(fetched.mock.calls.some(([url]) => url.pathname.includes("/fields/"))).toBe(false);

      // Client-submitted malicious ref: rejected before any ADO request.
      const noFetch = vi.fn(() => {
        throw new Error("should not call ADO");
      });
      vi.stubGlobal("fetch", noFetch);
      const clientRes = await statePatch(task.id, {
        state: "Active",
        expectedState: "New",
        expectedRev: 4,
        fields: [{ referenceName: badRef, value: "x" }],
      });
      expect(clientRes.status, `client bad ref: ${badRef}`).toBe(400);
      expect(noFetch).not.toHaveBeenCalled();
    }
  });

  it("enforces expectedRev rules and duplicate/length checks in the PATCH body schema without calling ADO", async () => {
    const task = await connectAndSeed({ 1: item("Schema", { _rev: 4, "System.State": "New" }) });
    const fetched = vi.fn(() => {
      throw new Error("schema validation must block before ADO");
    });
    vi.stubGlobal("fetch", fetched);

    const invalidBodies: unknown[] = [
      // expectedRev without fields
      { state: "Active", expectedState: "New", expectedRev: 4 },
      // fields without expectedRev
      { state: "Active", expectedState: "New", fields: [{ referenceName: "Custom.A", value: 1 }] },
      // empty fields array
      { state: "Active", expectedState: "New", expectedRev: 4, fields: [] },
      // More fields than one form can collect
      {
        state: "Active",
        expectedState: "New",
        expectedRev: 4,
        fields: Array.from({ length: 31 }, (_, i) => ({ referenceName: `Custom.F${i}`, value: i })),
      },
      // duplicate referenceName ignoring case
      {
        state: "Active",
        expectedState: "New",
        expectedRev: 4,
        fields: [
          { referenceName: "Custom.Est", value: 1 },
          { referenceName: "custom.est", value: 2 },
        ],
      },
      // negative or non-integer expectedRev
      { state: "Active", expectedState: "New", expectedRev: -1, fields: [{ referenceName: "Custom.A", value: 1 }] },
      { state: "Active", expectedState: "New", expectedRev: 1.5, fields: [{ referenceName: "Custom.A", value: 1 }] },
      // extra property on top-level or field entry
      {
        state: "Active",
        expectedState: "New",
        expectedRev: 4,
        fields: [{ referenceName: "Custom.A", value: 1, extra: true }],
      },
      { state: "Active", expectedState: "New", extra: true },
    ];

    for (const body of invalidBodies) {
      const res = await statePatch(task.id, body);
      expect(res.status).toBe(400);
    }
    expect(fetched).not.toHaveBeenCalled();
  });

  it("accepts more fields than one refusal can name, because a form keeps the fields of earlier refusals", () => {
    const fields = Array.from({ length: 11 }, (_, i) => ({ referenceName: `Custom.F${i}`, value: i }));
    const body = { state: "Active", expectedState: "New", expectedRev: 4, fields };
    expect(updateWorkItemStateSchema.safeParse(body).success).toBe(true);
  });

  it("throws adoItemChanged, refreshes the task, and writes nothing when expectedRev differs from fresh rev or current-values read rev", async () => {
    const task = await connectAndSeed({ 1: item("Rev check", { _rev: 4, "System.State": "New" }) });

    // Case 1: expectedRev mismatch on submit.
    const submitFetch = vi.fn(async (_url: URL, init?: RequestInit) => {
      if (init?.method === "PATCH") throw new Error("must not PATCH when rev changed");
      return workItemResponse(1, item("Edited in ADO", { _rev: 5, "System.State": "New" }));
    });
    vi.stubGlobal("fetch", submitFetch);

    const submitRes = await statePatch(task.id, {
      state: "Active",
      expectedState: "New",
      expectedRev: 4,
      fields: [{ referenceName: "Custom.Estimate", value: 3 }],
    });
    expect(submitRes.status).toBe(400);
    expect(await submitRes.json()).toMatchObject({ code: "adoItemChanged" });
    expect(submitFetch).toHaveBeenCalledTimes(1);
    expect((await listTasks())[0]).toMatchObject({ title: "Edited in ADO" });
    expect((await listTaskLinks())[task.id]).toMatchObject({ metadata: { rev: 5 } });

    // Case 2: current-values GET during refusal sees a newer rev than reread -> applies fresh full item & throws adoItemChanged.
    const defs: Record<string, StubFieldDef> = { "Custom.Estimate": { name: "Estimate", type: "double" } };
    let fullGetCount = 0;
    const raceFetch = vi.fn(async (url: URL, init?: RequestInit) => {
      const lookup = mockFieldLookups(url, defs);
      if (lookup) return lookup;
      if (init?.method === "PATCH") {
        return ruleError400([{ fieldReferenceName: "Custom.Estimate", fieldStatusFlags: "required, invalidEmpty" }]);
      }
      if (url.searchParams.get("fields") === "Custom.Estimate") {
        return Response.json({ id: 1, rev: 6, fields: { "Custom.Estimate": 10 } });
      }
      fullGetCount += 1;
      if (fullGetCount <= 2) {
        return workItemResponse(1, item("Edited in ADO", { _rev: 5, "System.State": "New" }));
      }
      return workItemResponse(1, item("Changed mid-refusal", { _rev: 6, "System.State": "New" }));
    });
    vi.stubGlobal("fetch", raceFetch);

    const raceRes = await statePatch(task.id, { state: "Active", expectedState: "New" });
    expect(raceRes.status).toBe(400);
    expect(await raceRes.json()).toMatchObject({ code: "adoItemChanged" });
    expect((await listTasks())[0]).toMatchObject({ title: "Changed mid-refusal" });
    expect((await listTaskLinks())[task.id]).toMatchObject({ metadata: { rev: 6 } });
  });

  it.each([true, false])(
    "handles timeout after sending field values (change saved: %s) with one PATCH only",
    async (saved) => {
      const task = await connectAndSeed({ 1: item("Timeout values", { _rev: 4, "System.State": "New" }) });
      const defs: Record<string, StubFieldDef> = { "Custom.Estimate": { name: "Estimate", type: "double" } };
      let patches = 0;
      const fetched = vi.fn(async (url: URL, init?: RequestInit) => {
        const lookup = mockFieldLookups(url, defs);
        if (lookup) return lookup;
        if (init?.method === "PATCH") {
          patches += 1;
          throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
        }
        return patches > 0 && saved
          ? workItemResponse(1, item("Timeout values", { _rev: 5, "System.State": "Active" }))
          : workItemResponse(1, item("Timeout values", { _rev: 4, "System.State": "New" }));
      });
      vi.stubGlobal("fetch", fetched);

      const res = await statePatch(task.id, {
        state: "Active",
        expectedState: "New",
        expectedRev: 4,
        fields: [{ referenceName: "Custom.Estimate", value: 6 }],
      });
      expect(patches).toBe(1);
      if (saved) {
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ outcome: "updated" });
        expect((await listTaskLinks())[task.id]).toMatchObject({ state: "Active", metadata: { rev: 5 } });
      } else {
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ code: "adoFetchFailed" });
      }
    },
  );

  it("refuses field submissions when write-back is off or caller is a guest", async () => {
    const task = await connectAndSeed({ 1: item("Protected", { _rev: 4, "System.State": "New" }) });
    const fetched = vi.fn(() => {
      throw new Error("should not call ADO");
    });
    vi.stubGlobal("fetch", fetched);

    // Guest refused in service.
    await runAsTenant("guest-2", async () => {
      await expect(
        updateWorkItemState(task.id, {
          state: "Active",
          expectedState: "New",
          expectedRev: 4,
          fields: [{ referenceName: "Custom.Estimate", value: 2 }],
        }),
      ).rejects.toThrow(GuestNotAllowedError);
    });

    // Write-back off refused in route.
    await setAzureDevOpsWriteBackEnabled(false);
    const offRes = await statePatch(task.id, {
      state: "Active",
      expectedState: "New",
      expectedRev: 4,
      fields: [{ referenceName: "Custom.Estimate", value: 2 }],
    });
    expect(offRes.status).toBe(400);
    expect(await offRes.json()).toMatchObject({ code: "adoWriteBackDisabled" });
    expect(fetched).not.toHaveBeenCalled();
  });

  it("preselects the current value of a number list whose choices Azure DevOps sends as text", () => {
    const form = mergeRequiredFields(null, {
      rev: 4,
      state: "Active",
      url: "https://dev.azure.com/Contoso/Alpha/_workitems/edit/1",
      fields: [
        {
          referenceName: "Microsoft.VSTS.Common.Priority",
          name: "Priority",
          kind: "list",
          allowedValues: ["1", "2", "3"],
          currentValue: 2,
          problem: "invalid",
        },
      ],
      unsupported: [],
    });
    expect(form.values).toEqual({ "Microsoft.VSTS.Common.Priority": "1" });
  });

  it("merges second refusal form state keeping earlier fields and typed values while adding new fields and updating problems", () => {
    const first = mergeRequiredFields(null, {
      rev: 4,
      state: "Active",
      url: "https://dev.azure.com/Contoso/Alpha/_workitems/edit/1",
      fields: [
        { referenceName: "Custom.Estimate", name: "Estimate", kind: "number", problem: "required" },
        {
          referenceName: "Custom.Tier",
          name: "Tier",
          kind: "list",
          allowedValues: ["Low", "High"],
          currentValue: "Low",
          problem: "invalid",
        },
      ],
      unsupported: [],
    });
    expect(first.values).toEqual({ "Custom.Estimate": "","Custom.Tier": "0" });

    // User types Estimate = "8" and selects Tier = "High" (index "1").
    const edited = { ...first, values: { "Custom.Estimate": "8", "Custom.Tier": "1" } };

    // Second refusal: Estimate is no longer rejected, Tier is invalid, and ReasonCode is newly required with a currentValue.
    const second = mergeRequiredFields(edited, {
      rev: 4,
      state: "Active",
      url: "https://dev.azure.com/Contoso/Alpha/_workitems/edit/1",
      fields: [
        {
          referenceName: "Custom.Tier",
          name: "Tier",
          kind: "list",
          allowedValues: ["High", "Critical"],
          problem: "invalid",
        },
        {
          referenceName: "Custom.ReasonCode",
          name: "Reason Code",
          kind: "text",
          currentValue: "Planned",
          problem: "required",
        },
      ],
      unsupported: [],
    });

    expect(second.version).toBe(2);
    expect(second.fields.map((f) => ({ ref: f.referenceName, problem: f.problem }))).toEqual([
      { ref: "Custom.Estimate", problem: null },
      { ref: "Custom.Tier", problem: "invalid" },
      { ref: "Custom.ReasonCode", problem: "required" },
    ]);
    // Earlier typed Estimate kept; Tier remapped to index "0" ("High" in the updated allowedValues); ReasonCode prefilled.
    expect(second.values).toEqual({
      "Custom.Estimate": "8",
      "Custom.Tier": "0",
      "Custom.ReasonCode": "Planned",
    });
  });
});
