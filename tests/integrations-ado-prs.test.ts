import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllData, exportBackup } from "@/app/api/backup/backup";
import { PATCH as patchSettings } from "@/app/api/integrations/settings/route";
import { POST as postSync } from "@/app/api/integrations/sync/route";
import { getDb } from "@/db/client";
import { OWNER_TENANT, pullRequests, settings } from "@/db/schema";
import { createGuestSession, GUEST_COOKIE } from "@/lib/auth";
import { runAsTenant } from "@/lib/tenant";
import { proxy } from "@/proxy";
import { GuestNotAllowedError } from "@/services/errors";
import {
  ADO_KEYS,
  disconnectAzureDevOps,
  getPublicIntegrationSettings,
  setIcsUrl,
} from "@/services/integrations/config";
import {
  getAdoSyncStatus,
  listConnectedPullRequests,
  listPullRequests,
  syncPullRequests,
} from "@/services/integrations/pull-requests";
import { ADO_STALE_MS, refreshAzureDevOpsIfStale, syncIntegrations } from "@/services/integrations/sync";
import { connectAndSyncAzureDevOps } from "@/services/integrations/work-items";
import { listTasks } from "@/services/tasks";

/** Stands in for the cookies of a real request, which only exist inside Next.js. Here nobody is logged in. */
vi.mock("next/headers.js", () => ({ cookies: async () => ({ get: () => undefined }) }));

const PAT = "secretpat0123456789abcdefWXYZ";
const ORG_URL = "https://dev.azure.com/Contoso";
const MY_ID = "11111111-2222-3333-4444-555555555555";
const OTHER_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const CONNECTION = {
  project: "Alpha Team",
  targetProjectId: null,
};
const ROUTE_CONTEXT = { params: Promise.resolve({}) };

type FakePr = {
  pullRequestId: number;
  title?: string;
  isDraft?: boolean;
  creationDate?: string;
  createdBy?: { id?: string; displayName?: string; uniqueName?: string };
  repository?: { id: string; name: string; project?: { name?: string } };
  reviewers?: { id: string; vote?: number; isContainer?: boolean }[];
  url?: string;
};

const makePr = (id: number, overrides: Partial<FakePr> = {}): FakePr => ({
  pullRequestId: id,
  title: `PR ${id}`,
  isDraft: false,
  creationDate: `2026-03-10T10:${String(id % 60).padStart(2, "0")}:00Z`,
  createdBy: { id: OTHER_ID, displayName: "Ada Lovelace" },
  repository: { id: "repo-1", name: "web app", project: { name: "Alpha Team" } },
  reviewers: [{ id: MY_ID, vote: 0 }],
  url: `https://dev.azure.com/Contoso/_apis/git/repositories/repo-1/pullRequests/${id}`,
  ...overrides,
});

const workItem = (title: string) => ({
  "System.Title": title,
  "System.State": "Active",
  "System.TeamProject": "Alpha Team",
});

function stubAzure({
  userId = MY_ID,
  prs = [],
  workItems = {},
  connectionDataResponse,
  prResponse,
}: {
  userId?: string;
  prs?: FakePr[];
  workItems?: Record<number, Record<string, unknown>>;
  connectionDataResponse?: () => Response | Promise<Response>;
  prResponse?: (url: URL) => Response | Promise<Response>;
}) {
  const fetched = vi.fn(async (input: URL | string, init?: RequestInit) => {
    const url = input instanceof URL ? input : new URL(input);
    if (url.pathname.endsWith("/wiql")) {
      return Response.json({ workItems: Object.keys(workItems).map((id) => ({ id: Number(id) })) });
    }
    if (url.pathname.endsWith("/workitemsbatch")) {
      const { ids } = JSON.parse(String(init?.body)) as { ids: number[] };
      return Response.json({ value: ids.map((id) => (workItems[id] ? { id, fields: workItems[id] } : null)) });
    }
    if (url.pathname.endsWith("/connectionData")) {
      if (connectionDataResponse) return connectionDataResponse();
      return Response.json({ authenticatedUser: { id: userId } });
    }
    if (url.pathname.endsWith("/git/pullrequests")) {
      if (prResponse) return prResponse(url);
      const skip = Number(url.searchParams.get("$skip") ?? "0");
      const top = Number(url.searchParams.get("$top") ?? "100");
      return Response.json({ value: prs.slice(skip, skip + top) });
    }
    throw new Error(`Unexpected fetch: ${url.href}`);
  });
  vi.stubGlobal("fetch", fetched);
  return fetched;
}

const jsonRequest = (url: string, method: "POST" | "PATCH", body: unknown) =>
  new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeAll(() => {
  process.env.LIFEOS_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "lifeos-ado-prs-")), "test.db");
});
beforeEach(async () => {
  vi.stubEnv("AZURE_DEVOPS_PAT", PAT);
  vi.stubEnv("AZURE_DEVOPS_ORG_URL", ORG_URL);
  await clearAllData();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
afterAll(async () => {
  (await getDb()).$client.close();
});

describe("pull request sync", () => {
  it("filters to direct vote-0 non-draft PRs by others, builds web URLs, and looks up the identity", async () => {
    const fetched = stubAzure({
      prs: [
        makePr(10, {
          title: "Add caching",
          reviewers: [{ id: MY_ID.toUpperCase(), vote: 0 }, { id: OTHER_ID, vote: 10 }],
        }),
        makePr(11, { title: "Draft PR", isDraft: true }),
        makePr(12, { title: "My own PR", createdBy: { id: MY_ID, displayName: "Me" } }),
        makePr(13, { title: "Already approved", reviewers: [{ id: MY_ID, vote: 10 }] }),
        makePr(14, { title: "Approved with suggestions", reviewers: [{ id: MY_ID, vote: 5 }] }),
        makePr(15, { title: "Waiting for author", reviewers: [{ id: MY_ID, vote: -5 }] }),
        makePr(16, { title: "Rejected", reviewers: [{ id: MY_ID, vote: -10 }] }),
        makePr(17, { title: "Team container only", reviewers: [{ id: MY_ID, vote: 0, isContainer: true }] }),
        makePr(18, { title: "Not my reviewer entry", reviewers: [{ id: OTHER_ID, vote: 0 }] }),
      ],
    });
    await connectAndSyncAzureDevOps(CONNECTION);
    const result = await syncPullRequests();
    expect(result).toEqual({ pullRequests: 1, access: "ok" });

    const rows = await listPullRequests();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      number: 10,
      title: "Add caching",
      repository: "web app",
      author: "Ada Lovelace",
      url: "https://dev.azure.com/Contoso/Alpha%20Team/_git/web%20app/pullrequest/10",
    });

    const prCall = fetched.mock.calls.find(([u]) => String(u).includes("/git/pullrequests"))!;
    const prUrl = prCall[0] as URL;
    expect(prUrl.pathname).toBe("/Contoso/Alpha%20Team/_apis/git/pullrequests");
    expect(prUrl.searchParams.get("searchCriteria.status")).toBe("active");
    expect(prUrl.searchParams.get("searchCriteria.reviewerId")).toBe(MY_ID);
    expect(prUrl.searchParams.get("$top")).toBe("100");
    expect(prUrl.searchParams.get("$skip")).toBe("0");

  });

  it("pages with $skip in chunks of 100 and stops at 200", async () => {
    const many = Array.from({ length: 240 }, (_, index) => makePr(index + 1));
    const fetched = stubAzure({ prs: many });
    await connectAndSyncAzureDevOps(CONNECTION);

    const result = await syncPullRequests();
    expect(result).toEqual({ pullRequests: 200, access: "ok" });
    expect(await listPullRequests()).toHaveLength(200);

    const prUrls = fetched.mock.calls
      .map(([u]) => new URL(String(u)))
      .filter((u) => u.pathname.endsWith("/git/pullrequests"));
    expect(prUrls.map((u) => u.searchParams.get("$skip"))).toEqual(["0", "100"]);
  });

  it("replaces the cache in one batch so closed and voted PRs disappear", async () => {
    stubAzure({ prs: [makePr(1), makePr(2)] });
    await connectAndSyncAzureDevOps(CONNECTION);
    await syncPullRequests();
    expect((await listPullRequests()).map((pr) => pr.number).sort()).toEqual([1, 2]);

    // PR 1 is closed (missing) and PR 2 now has vote 10 -> only PR 3 remains.
    stubAzure({ prs: [makePr(2, { reviewers: [{ id: MY_ID, vote: 10 }] }), makePr(3)] });
    await syncPullRequests();
    expect((await listPullRequests()).map((pr) => pr.number)).toEqual([3]);

    stubAzure({ prs: [] });
    await syncPullRequests();
    expect(await listPullRequests()).toEqual([]);
  });

  it.each([
    ["401 on connectionData", { connectionDataResponse: () => new Response("no", { status: 401 }) }],
    ["403 on pullrequests", { prResponse: () => new Response("forbidden", { status: 403 }) }],
    ["203 sign-in page on pullrequests", { prResponse: () => new Response("<html>sign in</html>", { status: 203 }) }],
  ])("turns off only pull requests on %s, keeping work item sync and connect working", async (_label, denial) => {
    // Seed an existing PR first so we prove access denial clears stale cached rows.
    stubAzure({ prs: [makePr(9)], workItems: { 1: workItem("First task") } });
    await connectAndSyncAzureDevOps(CONNECTION);
    await syncPullRequests();
    expect(await listPullRequests()).toHaveLength(1);

    // Now PR access is denied, while work items continue to sync.
    stubAzure({
      workItems: { 1: workItem("Updated task") },
      ...denial,
    });
    const synced = await syncIntegrations("azure_devops");
    expect(synced.azureDevOps).toMatchObject({ items: 1, pullRequests: 0 });
    expect((await listTasks())[0]?.title).toBe("Updated task");
    expect(await listPullRequests()).toEqual([]);
    expect((await getPublicIntegrationSettings()).azureDevOps.prAccess).toBe("denied");

    // Adding Code (Read) to the same token is enough: the next sync works without reconnecting.
    stubAzure({ prs: [makePr(10)], workItems: { 1: workItem("Updated task") } });
    await syncIntegrations("azure_devops");
    expect((await listPullRequests()).map((pr) => pr.number)).toEqual([10]);
    expect((await getPublicIntegrationSettings()).azureDevOps.prAccess).toBeNull();

    // Reconnecting through the settings route loads the new token's pull requests.
    const newId = "99999999-8888-7777-6666-555555555555";
    stubAzure({
      userId: newId,
      workItems: { 1: workItem("Reconnected task") },
      prs: [makePr(42, { reviewers: [{ id: newId, vote: 0 }] })],
    });
    const res = await patchSettings(
      jsonRequest("http://localhost/api/integrations/settings", "PATCH", { azureDevOps: CONNECTION }),
      ROUTE_CONTEXT,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { azureDevOps: { prAccess: string | null }; items: number; pullRequests: number };
    expect(body.items).toBe(1);
    expect(body.pullRequests).toBe(1);
    expect(body.azureDevOps.prAccess).toBeNull();
    expect((await listPullRequests()).map((pr) => pr.number)).toEqual([42]);
  });

  it("keeps cached pull requests on a temporary failure", async () => {
    stubAzure({ prs: [makePr(7)], workItems: { 1: workItem("Task") } });
    await connectAndSyncAzureDevOps(CONNECTION);
    await syncPullRequests();
    expect((await listPullRequests()).map((pr) => pr.number)).toEqual([7]);

    stubAzure({
      workItems: { 1: workItem("Task") },
      prResponse: () => new Response("server error", { status: 500 }),
    });
    const synced = await syncIntegrations("azure_devops");
    expect(synced.azureDevOps).toMatchObject({ items: 1, pullRequests: null });
    expect((await listPullRequests()).map((pr) => pr.number)).toEqual([7]);
    expect((await getPublicIntegrationSettings()).azureDevOps.prAccess).toBe("error");

    // The next successful sync clears the message.
    stubAzure({ prs: [makePr(8)], workItems: { 1: workItem("Task") } });
    await syncIntegrations("azure_devops");
    expect((await listPullRequests()).map((pr) => pr.number)).toEqual([8]);
    expect((await getPublicIntegrationSettings()).azureDevOps.prAccess).toBeNull();
  });

  it("clears cached pull requests on every reconnect, even for the same project when the PR call fails with 500", async () => {
    stubAzure({ prs: [makePr(7)], workItems: { 1: workItem("Task") } });
    await connectAndSyncAzureDevOps(CONNECTION);
    await syncPullRequests();
    expect((await listPullRequests()).map((pr) => pr.number)).toEqual([7]);

    // Reconnect with the same project while the pull request endpoint returns 500.
    stubAzure({
      workItems: { 1: workItem("Task") },
      prResponse: () => new Response("server error", { status: 500 }),
    });
    const res = await patchSettings(
      jsonRequest("http://localhost/api/integrations/settings", "PATCH", { azureDevOps: CONNECTION }),
      ROUTE_CONTEXT,
    );
    expect(res.status).toBe(200);
    expect(await listPullRequests()).toEqual([]);
    expect((await getPublicIntegrationSettings()).azureDevOps.prAccess).toBe("error");
  });

  it("uses the identity of the current token on every sync", async () => {
    stubAzure({ prs: [makePr(7)] });
    await connectAndSyncAzureDevOps(CONNECTION);
    await syncPullRequests();

    const otherId = "99999999-8888-7777-6666-555555555555";
    stubAzure({ userId: otherId, prs: [makePr(7), makePr(8, { reviewers: [{ id: otherId, vote: 0 }] })] });
    await syncPullRequests();
    expect((await listPullRequests()).map((pr) => pr.number)).toEqual([8]);
  });

  it("leaves pull requests out of backups and clears them on disconnect and clearAllData", async () => {
    stubAzure({ prs: [makePr(5)] });
    await connectAndSyncAzureDevOps(CONNECTION);
    await syncPullRequests();

    const backup = await exportBackup();
    expect(backup.data).not.toHaveProperty("pullRequests");
    expect(JSON.stringify(backup)).not.toContain(PAT);

    await disconnectAzureDevOps();
    expect(await (await getDb()).select().from(pullRequests).all()).toEqual([]);
    expect(await listConnectedPullRequests()).toBeNull();
    expect(await getAdoSyncStatus()).toBeNull();

    stubAzure({ prs: [makePr(6)] });
    await connectAndSyncAzureDevOps(CONNECTION);
    await syncPullRequests();
    expect(await listPullRequests()).toHaveLength(1);

    await clearAllData();
    expect(await (await getDb()).select().from(pullRequests).all()).toEqual([]);
  });
});

describe("automatic stale refresh", () => {
  it("runs once for two parallel refreshes when stale, refreshes only Azure DevOps (not Outlook), and skips when fresh", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-03-10T10:00:00.000Z") });
    await setIcsUrl("https://outlook.office365.com/owa/calendar/abc/secret/calendar.ics");

    stubAzure({ workItems: { 1: workItem("Initial") }, prs: [makePr(1)] });
    await connectAndSyncAzureDevOps(CONNECTION);
    await syncPullRequests();

    // Fresh (< 15 min): skipped without calling fetch.
    vi.setSystemTime(new Date("2026-03-10T10:15:00.000Z"));
    const freshFetch = stubAzure({ workItems: { 1: workItem("Should not run") }, prs: [makePr(2)] });
    expect(await refreshAzureDevOpsIfStale()).toMatchObject({ skipped: true });
    expect(freshFetch).not.toHaveBeenCalled();

    // Over 15 min old: two parallel refreshes claim atomically so only one calls Azure DevOps.
    vi.setSystemTime(new Date("2026-03-10T10:15:01.000Z"));
    let wiqlCalls = 0;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const parallelFetch = vi.fn(async (input: URL | string, init?: RequestInit) => {
      const url = input instanceof URL ? input : new URL(input);
      if (url.hostname.includes("outlook")) throw new Error("Auto refresh must not fetch Outlook");
      if (url.pathname.endsWith("/wiql")) {
        wiqlCalls += 1;
        await firstGate;
        return Response.json({ workItems: [{ id: 1 }] });
      }
      if (url.pathname.endsWith("/workitemsbatch")) {
        const { ids } = JSON.parse(String(init?.body)) as { ids: number[] };
        return Response.json({ value: ids.map((id) => ({ id, fields: workItem("Refreshed") })) });
      }
      if (url.pathname.endsWith("/connectionData")) {
        return Response.json({ authenticatedUser: { id: MY_ID } });
      }
      if (url.pathname.endsWith("/git/pullrequests")) {
        return Response.json({ value: [makePr(2)] });
      }
      throw new Error(`Unexpected fetch: ${url.href}`);
    });
    vi.stubGlobal("fetch", parallelFetch);

    const first = refreshAzureDevOpsIfStale();
    const second = refreshAzureDevOpsIfStale();
    // Let both reach the claim step before releasing the first network call.
    await Promise.resolve();
    await Promise.resolve();
    releaseFirst();

    const results = await Promise.all([first, second]);
    expect(results.filter((r) => !r.skipped)).toHaveLength(1);
    expect(results.filter((r) => r.skipped)).toHaveLength(1);
    expect(wiqlCalls).toBe(1);
    expect((await listTasks())[0]?.title).toBe("Refreshed");
    expect((await listPullRequests()).map((pr) => pr.number)).toEqual([2]);

    // The sync API route also supports { provider: "azure_devops", ifStale: true }.
    const res = await postSync(
      jsonRequest("http://localhost/api/integrations/sync", "POST", { provider: "azure_devops", ifStale: true }),
      ROUTE_CONTEXT,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ skipped: true });
    expect(ADO_STALE_MS).toBe(15 * 60 * 1000);
  });
});

describe("guests", () => {
  it("refuses guests in pull request services, auto-refresh, and the sync route", async () => {
    await runAsTenant("guest-1", async () => {
      await expect(listPullRequests()).rejects.toThrow(GuestNotAllowedError);
      await expect(listConnectedPullRequests()).rejects.toThrow(GuestNotAllowedError);
      await expect(getAdoSyncStatus()).rejects.toThrow(GuestNotAllowedError);
      await expect(syncPullRequests()).rejects.toThrow(GuestNotAllowedError);
      await expect(refreshAzureDevOpsIfStale()).rejects.toThrow(GuestNotAllowedError);
    });

    vi.stubEnv("APP_PASSWORD", "password-for-tests");
    vi.stubEnv("GUEST_MODE", "1");
    const request = new NextRequest("http://localhost/api/integrations/sync", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        cookie: `${GUEST_COOKIE}=${createGuestSession("guest-1")}`,
      },
      body: JSON.stringify({ provider: "azure_devops", ifStale: true }),
    });
    expect(proxy(request).status).toBe(403);
  });
});
