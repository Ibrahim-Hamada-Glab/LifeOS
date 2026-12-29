import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as closeRoute } from "@/app/api/auth/guest/close/route";
import { POST as heartbeatRoute } from "@/app/api/auth/guest/heartbeat/route";
import { POST as startRoute } from "@/app/api/auth/guest/route";
import { POST as logOutRoute } from "@/app/api/auth/logout/route";
import { GET as cronRoute } from "@/app/api/cron/guests/route";
import { GET as listTasksRoute } from "@/app/api/tasks/route";
import { getDb } from "@/db/client";
import { OWNER_TENANT, tasks, tenants } from "@/db/schema";
import { GUEST_COOKIE, SESSION_COOKIE, createSession, readGuestSession } from "@/lib/auth";
import { LOGIN_LANGUAGE_COOKIE } from "@/i18n/login-language";
import { getServerSettings } from "@/i18n/server";
import { MAX_GUESTS_PER_ADDRESS } from "@/lib/limits";
import { runAsTenant } from "@/lib/tenant";
import { deleteGuest } from "@/services/guests";
import { getSettings, updateSettings } from "@/services/settings";

/** Stands in for the cookies of a real request, which only exist inside Next.js. */
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers.js", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { value: jar.get(name)! } : undefined),
  }),
}));

const CRON_SECRET = "cron-secret";
const LONG_AGO = "2020-01-01T00:00:00.000Z";
const context = { params: Promise.resolve({}) };

const post = (route: typeof startRoute, headers: Record<string, string> = {}) =>
  route(
    new Request("https://lifeos.example.com/api", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: "{}",
    }),
    context,
  );
const runCron = (authorization?: string) =>
  cronRoute(new Request("https://lifeos.example.com/api", { headers: authorization ? { authorization } : {} }), context);
const guestRow = async (id: string) => (await getDb()).select().from(tenants).where(eq(tenants.id, id)).get();

/** Starts a guest and keeps its cookie, like a browser does. */
async function startGuest(): Promise<string> {
  const response = await post(startRoute);
  const cookie = response.headers.get("set-cookie")!;
  jar.set(GUEST_COOKIE, cookie.match(/=([^;]+)/)![1]);
  return readGuestSession(jar.get(GUEST_COOKIE))!;
}

beforeAll(() => {
  process.env.LIFEOS_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "lifeos-routes-")), "test.db");
});
beforeEach(() => {
  vi.stubEnv("APP_PASSWORD", "correct horse");
  vi.stubEnv("GUEST_MODE", "1");
  vi.stubEnv("CRON_SECRET", CRON_SECRET);
  vi.stubEnv("VERCEL", "");
});
afterEach(async () => {
  jar.clear();
  vi.unstubAllEnvs();
  for (const { id } of await (await getDb()).select().from(tenants).all()) await deleteGuest(id);
});
afterAll(async () => (await getDb()).$client.close());

describe("starting a guest", () => {
  it("is refused when guest mode is off", async () => {
    vi.stubEnv("GUEST_MODE", "");
    const response = await post(startRoute);
    expect(response.status).toBe(404);
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("sets a protected cookie that ends with the browser session", async () => {
    const cookie = (await post(startRoute)).headers.get("set-cookie")!;
    expect(cookie).toMatch(/; HttpOnly; Secure; SameSite=Lax$/);
    expect(cookie).not.toContain("Max-Age");
  });

  it("continues an active guest, but replaces one that has ended", async () => {
    const first = await startGuest();
    expect((await post(startRoute)).headers.get("set-cookie")).toBeNull();
    await deleteGuest(first);
    expect(await startGuest()).not.toBe(first);
  });

  it("does not start one for the owner", async () => {
    jar.set(SESSION_COOKIE, createSession());
    expect((await post(startRoute)).headers.get("set-cookie")).toBeNull();
  });

  it("limits guests per address only where the address can be trusted", async () => {
    const start = (address: string) => post(startRoute, { "x-forwarded-for": address });
    for (let i = 0; i <= MAX_GUESTS_PER_ADDRESS; i++) expect((await start("203.0.113.1")).status).toBe(200);
    vi.stubEnv("VERCEL", "1");
    for (let i = 0; i < MAX_GUESTS_PER_ADDRESS; i++) expect((await start("203.0.113.2")).status).toBe(200);
    expect((await start("203.0.113.2")).status).toBe(429);
    expect((await start("203.0.113.3")).status).toBe(200);
  });
});

describe("the language picked on the login page", () => {
  const pageLanguage = async () => (await getServerSettings()).settings.language;
  const saveOwnerLanguage = (language: "en" | "ar") => runAsTenant(OWNER_TENANT, () => updateSettings({ language }));

  afterEach(() => saveOwnerLanguage("en"));

  it("changes the login page without touching the owner's saved language", async () => {
    await saveOwnerLanguage("ar");
    expect(await pageLanguage()).toBe("ar");
    jar.set(LOGIN_LANGUAGE_COOKIE, "en");
    expect(await pageLanguage()).toBe("en");
    jar.set(SESSION_COOKIE, createSession());
    expect(await pageLanguage()).toBe("ar");
  });

  it("is ignored when the cookie holds something else", async () => {
    await saveOwnerLanguage("ar");
    jar.set(LOGIN_LANGUAGE_COOKIE, "fr");
    expect(await pageLanguage()).toBe("ar");
    expect((await runAsTenant(await startGuest(), getSettings)).language).toBe("en");
  });

  it("is where a new guest starts, and what an ended guest sees", async () => {
    jar.set(LOGIN_LANGUAGE_COOKIE, "ar");
    const id = await startGuest();
    expect((await runAsTenant(id, getSettings)).language).toBe("ar");
    await deleteGuest(id);
    expect(await pageLanguage()).toBe("ar");
  });
});

describe("a guest's requests", () => {
  it("reach the guest's own data, and nothing without a login", async () => {
    const list = () => listTasksRoute(new Request("https://lifeos.example.com/api/tasks"), context);
    expect((await list()).status).toBe(401);
    const id = await startGuest();
    const rows = (await (await list()).json()) as { tenantId: string }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.tenantId === id)).toBe(true);
  });

  it("mark the guest as closed, and as open again", async () => {
    const id = await startGuest();
    expect((await post(closeRoute)).status).toBe(204);
    expect((await guestRow(id))?.closedAt).not.toBeNull();
    expect((await post(heartbeatRoute)).status).toBe(204);
    expect((await guestRow(id))?.closedAt).toBeNull();
    await deleteGuest(id);
    expect((await post(heartbeatRoute)).status).toBe(401);
  });

  it.each([
    ["heartbeat", heartbeatRoute],
    ["close", closeRoute],
  ])("are the only ones that may use %s", async (_name, route) => {
    expect((await post(route)).status).toBe(401);
    jar.set(SESSION_COOKIE, createSession());
    expect((await post(route)).status).toBe(401);
  });
});

describe("logging out", () => {
  it("deletes a guest's data and both cookies", async () => {
    const id = await startGuest();
    const response = await post(logOutRoute);
    expect(response.headers.getSetCookie().map((cookie) => cookie.split("=")[0])).toEqual([SESSION_COOKIE, GUEST_COOKIE]);
    expect(await guestRow(id)).toBeUndefined();
    expect(await (await getDb()).select().from(tasks).where(eq(tasks.tenantId, id)).all()).toEqual([]);
  });

  it("keeps the owner's data", async () => {
    jar.set(SESSION_COOKIE, createSession());
    await post(logOutRoute);
    expect(await (await getDb()).select().from(tasks).all()).not.toEqual([]);
  });
});

describe("the daily cleanup", () => {
  it("needs the secret, and never runs without one", async () => {
    for (const given of [undefined, "Bearer wrong", CRON_SECRET]) expect((await runCron(given)).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "");
    for (const given of [undefined, "Bearer ", "Bearer undefined"]) expect((await runCron(given)).status).toBe(401);
  });

  it("deletes ended guests and keeps active ones", async () => {
    const ended = await startGuest();
    jar.clear();
    const active = await startGuest();
    await (await getDb()).update(tenants).set({ closedAt: LONG_AGO }).where(eq(tenants.id, ended)).run();
    expect((await runCron(`Bearer ${CRON_SECRET}`)).status).toBe(204);
    expect(await guestRow(ended)).toBeUndefined();
    expect(await guestRow(active)).toBeDefined();
  });
});
