import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllData, exportBackup, importBackup } from "@/app/api/backup/backup";
import { getDb } from "@/db/client";
import { externalLinks, tasks } from "@/db/schema";
import { createGuestSession, GUEST_COOKIE } from "@/lib/auth";
import { runAsTenant } from "@/lib/tenant";
import { runWithTimeZone } from "@/lib/timezone";
import { proxy } from "@/proxy";
import { GuestNotAllowedError, InvalidInputError } from "@/services/errors";
import {
  assertAzureOrgUrl,
  getAzureDevOpsConfig,
  getPublicIntegrationSettings,
} from "@/services/integrations/config";
import { requestAzure } from "@/services/integrations/azure-devops";
import { syncIntegrations } from "@/services/integrations/sync";
import {
  connectAndSyncAzureDevOps,
  syncAzureDevOps,
} from "@/services/integrations/work-items";
import { listTaskLinks } from "@/services/integrations/source-links";
import { createProject } from "@/services/projects";
import { deleteTask, listTasks, updateTask } from "@/services/tasks";

/** Stands in for the cookies of a real request, which only exist inside Next.js. Here nobody is logged in. */
vi.mock("next/headers.js", () => ({ cookies: async () => ({ get: () => undefined }) }));

const PAT = "secretpat0123456789abcdefWXYZ";
const CONNECTION = {
  orgUrl: "https://dev.azure.com/Contoso",
  project: "Alpha Team",
  pat: PAT,
  targetProjectId: null,
};

type Fields = Record<string, unknown>;
const item = (title: string, more: Fields = {}): Fields => ({
  "System.Title": title,
  "System.State": "Active",
  "System.TeamProject": "Alpha Team",
  ...more,
});

/** A stand-in for Azure DevOps: `open` answers the query, `items` the batch request. */
function serve(open: number[], items: Record<number, Fields>) {
  const fetched = vi.fn(async (url: URL, init: RequestInit) => {
    if (url.pathname.endsWith("/wiql")) return Response.json({ workItems: open.map((id) => ({ id })) });
    const { ids } = JSON.parse(String(init.body)) as { ids: number[] };
    return Response.json({ value: ids.map((id) => (items[id] ? { id, fields: items[id] } : null)) });
  });
  vi.stubGlobal("fetch", fetched);
  return fetched;
}

const taskTitled = async (title: string) => (await listTasks()).find((task) => task.title === title)!;
const stateOf = async (taskId: string) => (await listTaskLinks())[taskId]?.state;

beforeAll(() => {
  process.env.LIFEOS_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "lifeos-ado-")), "test.db");
});
beforeEach(async () => {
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
      const fetched = vi.fn(async () => new Response(null, { status: 302, headers: { location } }));
      vi.stubGlobal("fetch", fetched);
      await expect(connectAndSyncAzureDevOps(CONNECTION)).rejects.toMatchObject({ code: "adoFetchFailed" });
      expect(fetched).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    [new Response("no", { status: 401 }), "adoAuthFailed"],
    [new Response("<html>sign in</html>", { status: 203 }), "adoAuthFailed"],
    [new Response("x".repeat(2_000_001)), "adoTooLarge"],
  ])("reports a bad answer without the token", async (response, code) => {
    vi.stubGlobal("fetch", vi.fn(async () => response));
    const error = await connectAndSyncAzureDevOps(CONNECTION).catch((cause: Error) => cause);
    expect(error).toMatchObject({ code });
    expect((error as Error).message).not.toContain(PAT);
  });
});

describe("work item sync", () => {
  it("queries only open items of the project and turns them into tasks", async () => {
    const project = await createProject({ title: "Work" });
    const fetched = serve([1, 2], {
      1: item("Fix login", {
        "Microsoft.VSTS.Common.Priority": 1,
        "Microsoft.VSTS.Scheduling.TargetDate": "2026-03-19T22:00:00Z",
      }),
      2: item("Write docs", { "System.State": "New", "Microsoft.VSTS.Common.Priority": 4 }),
    });
    await runWithTimeZone("Africa/Cairo", () =>
      connectAndSyncAzureDevOps({ ...CONNECTION, targetProjectId: project.id }),
    );

    const [url, init] = fetched.mock.calls[0];
    expect(url.href).toBe("https://dev.azure.com/Contoso/Alpha%20Team/_apis/wit/wiql?$top=200&api-version=7.1");
    expect(String(init.body)).toContain("[System.State] NOT IN ('Closed', 'Done', 'Removed')");
    expect(fetched.mock.calls[1][0].href).toBe(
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
      1: item("Closes", { "System.State": "Closed" }),
      3: item("Edited", { "System.State": "Closed" }),
    });
    await syncAzureDevOps();

    expect(JSON.parse(String(fetched.mock.calls[1][1].body)).ids.sort()).toEqual([1, 2, 3]);
    expect(await taskTitled("Closes")).toMatchObject({ status: "done", completedAt: expect.any(String) });
    expect(await stateOf(closes.id)).toBe("Closed");
    expect(await taskTitled("Disappears")).toMatchObject({ status: "done" });
    expect(await stateOf(disappears.id)).toBe("Removed");
    expect(await taskTitled("Edited")).toMatchObject({ status: "todo", completedAt: null });
    expect(await stateOf(edited.id)).toBe("Closed");

    // Once closed/removed, subsequent syncs stop re-fetching them; re-opening via WIQL still updates in place.
    const nextFetch = serve([], {});
    await syncAzureDevOps();
    expect(nextFetch).toHaveBeenCalledTimes(1); // WIQL only, no batch call for terminal items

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
      connectAndSyncAzureDevOps({ ...CONNECTION, project: "Beta", pat: "otherpat0123456789" }),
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

describe("privacy", () => {
  it("masks the token, leaves it out of backups, and clears everything", async () => {
    serve([1], { 1: item("Secret keeper") });
    await connectAndSyncAzureDevOps(CONNECTION);

    const shown = await getPublicIntegrationSettings();
    expect(shown.azureDevOps).toMatchObject({ configured: true, hint: "…WXYZ", project: "Alpha Team" });
    expect(JSON.stringify(shown)).not.toContain(PAT);

    const backup = await exportBackup();
    expect(JSON.stringify(backup)).not.toContain(PAT);
    expect(backup.data.externalLinks).toHaveLength(1);
    await importBackup(backup);
    expect((await getAzureDevOpsConfig()).config?.pat).toBe(PAT);
    expect(Object.keys(await listTaskLinks())).toHaveLength(1);

    // A backup from before the links table existed (schema 8, before 0008_external_links) leaves no link behind.
    const { externalLinks: _links, ...data } = backup.data;
    await importBackup({ ...backup, schemaVersion: 8, data });
    expect(await listTaskLinks()).toEqual({});

    const [link] = backup.data.externalLinks;
    const hostile = { ...backup.data, externalLinks: [{ ...link, externalUrl: "javascript:alert(1)" }] };
    await expect(importBackup({ ...backup, data: hostile })).rejects.toThrow();

    await clearAllData();
    expect((await getAzureDevOpsConfig()).config).toBeNull();
    expect(await (await getDb()).select().from(externalLinks).all()).toEqual([]);
  });

  it("is refused for guests, by the services and by the proxy", async () => {
    await runAsTenant("guest-1", async () => {
      await expect(syncAzureDevOps()).rejects.toThrow(GuestNotAllowedError);
      await expect(connectAndSyncAzureDevOps(CONNECTION)).rejects.toThrow(GuestNotAllowedError);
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
