import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as logIn } from "@/app/api/auth/login/route";
import { POST as logOut } from "@/app/api/auth/logout/route";
import { GUEST_COOKIE, SESSION_COOKIE, SESSION_SECONDS, createGuestSession, createSession, isValidSession, readGuestSession } from "@/lib/auth";
import { safeNextPath } from "@/lib/next-path";
import { tenantFromCookies } from "@/lib/tenant";
import { proxy } from "@/proxy";

const HOST = "lifeos.example.com";
const context = { params: Promise.resolve({}) };

beforeEach(() => vi.stubEnv("APP_PASSWORD", "correct horse"));
afterEach(() => vi.unstubAllEnvs());

function visit(path: string, session?: string, host = HOST) {
  const headers = { host, ...(session && { cookie: `${SESSION_COOKIE}=${session}` }) };
  return proxy(new NextRequest(`https://${host}${path}`, { headers }));
}
const passes = (response: Response) => response.headers.get("x-middleware-next") === "1";

const postPassword = (password: string) =>
  logIn(
    new Request(`https://${HOST}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    }),
    context,
  );

describe("sessions", () => {
  it("accepts its own session until it expires", () => {
    const session = createSession(0);
    expect(isValidSession(session, SESSION_SECONDS * 1000 - 1)).toBe(true);
    expect(isValidSession(session, SESSION_SECONDS * 1000)).toBe(false);
  });

  it("rejects missing, forged and extended sessions", () => {
    const [expiresAt, signature] = createSession().split(".");
    for (const session of [undefined, "", "x", `${expiresAt}.x`, `${Number(expiresAt) + 1}.${signature}`]) {
      expect(isValidSession(session)).toBe(false);
    }
  });

  it("ends every session when the password or secret changes", () => {
    const session = createSession();
    vi.stubEnv("AUTH_SECRET", "new secret");
    expect(isValidSession(session)).toBe(false);
    vi.stubEnv("AUTH_SECRET", "");
    expect(isValidSession(session)).toBe(true);
    vi.stubEnv("APP_PASSWORD", "changed");
    expect(isValidSession(session)).toBe(false);
  });
});

describe("proxy with a password", () => {
  it("sends logged-out pages to the login and remembers where they were going", () => {
    expect(visit("/").headers.get("location")).toBe(`https://${HOST}/login`);
    expect(visit("/notes?id=1").headers.get("location")).toBe(`https://${HOST}/login?next=%2Fnotes%3Fid%3D1`);
  });

  it.each(["/api/tasks", "/api/uploads", "/api/backup", "/api/integrations/settings", "/api/auth/logout", "/api/integrations/briefing", "/api/integrations/webhook/x", "/api/mcp/x", "/api/mcp-other"])("answers 401 for %s", (path) => {
    expect(visit(path).status).toBe(401);
  });

  it.each(["/login", "/api/auth/login", "/api/mcp", "/api/integrations/webhook", "/api/cron/integrations", "/_next/static/a.js", "/favicon.svg"])("leaves %s open", (path) => {
    expect(passes(visit(path))).toBe(true);
  });

  it("hides note images from visitors without a login", () => {
    const response = visit("/uploads/a.png");
    expect(passes(response)).toBe(false);
    expect(response.headers.get("location")).toContain("/login");
  });

  it.each(["/lessons", "/lessons/a", "/lessons/a/raw"])("hides %s from visitors without a login", (path) => {
    expect(visit(path).headers.get("location")).toBe(`https://${HOST}/login?next=${encodeURIComponent(path)}`);
    expect(passes(visit(path, createSession()))).toBe(true);
  });

  it("lets a logged-in visitor through and skips the login page", () => {
    const session = createSession();
    expect(passes(visit("/notes", session))).toBe(true);
    expect(passes(visit("/api/tasks", session))).toBe(true);
    expect(visit("/login", session).headers.get("location")).toBe(`https://${HOST}/`);
  });

  it("sends framing headers on app pages, and leaves raw lessons and static assets alone", () => {
    const session = createSession();
    for (const [path, cookie] of [
      ["/", session],
      ["/login", undefined],
      ["/notes", session],
      ["/lessons", session],
      ["/lessons/a", session],
    ] as const) {
      const response = visit(path, cookie);
      expect(response.headers.get("content-security-policy")).toBe("frame-ancestors 'none'; frame-src 'self'");
      expect(response.headers.get("x-frame-options")).toBe("DENY");
    }
    for (const path of ["/lessons/a/raw", "/_next/static/a.js", "/api/tasks"]) {
      const response = visit(path, session);
      expect(response.headers.get("content-security-policy")).toBeNull();
      expect(response.headers.get("x-frame-options")).toBeNull();
    }
  });
});

describe("guests", () => {
  const visitAsGuest = (path: string, cookie = createGuestSession("guest-1")) =>
    proxy(new NextRequest(`https://${HOST}${path}`, { headers: { host: HOST, cookie: `${GUEST_COOKIE}=${cookie}` } }));

  beforeEach(() => vi.stubEnv("GUEST_MODE", "1"));

  it.each(["/", "/notes", "/api/tasks", "/login", "/api/auth/logout"])("opens %s", (path) => {
    expect(passes(visitAsGuest(path))).toBe(true);
  });

  it.each([
    "/api/chat",
    "/api/chat/settings",
    "/api/backup",
    "/api/uploads",
    "/uploads/a.png",
    "/lessons",
    "/lessons/a",
    "/lessons/a/raw",
    "/api/lessons/a",
    "/api/integrations/settings",
    "/api/integrations/sync",
    "/api/integrations/events",
    "/api/integrations/briefing",
    "/api/integrations/events/1/note",
  ])("refuses %s", (path) => {
    expect(visitAsGuest(path).status).toBe(403);
  });

  it("reads the tenant from the cookies, with the owner first", () => {
    const tenantOf = (cookies: Record<string, string>) =>
      tenantFromCookies({ get: (name) => (cookies[name] ? { value: cookies[name] } : undefined) });
    const guest = createGuestSession("guest-1");
    expect(tenantOf({ [GUEST_COOKIE]: guest })).toBe("guest-1");
    expect(tenantOf({ [GUEST_COOKIE]: guest, [SESSION_COOKIE]: createSession() })).toBe("owner");
    expect(tenantOf({ [GUEST_COOKIE]: `${guest}x` })).toBeNull();
    expect(tenantOf({})).toBeNull();
  });

  it("rejects forged cookies, and every guest when guest mode is off", () => {
    const signature = createGuestSession("guest-1").split(".")[1];
    for (const forged of ["", "guest-1", "guest-2.x", `guest-2.${signature}`, `owner.${signature}`]) {
      expect(readGuestSession(forged)).toBeNull();
    }
    vi.stubEnv("GUEST_MODE", "");
    expect(visitAsGuest("/api/tasks").status).toBe(401);
  });

  it("never accepts a guest's cookie as the owner's, or the other way round", () => {
    expect(isValidSession(createGuestSession(String(Date.now() + 1_000_000)))).toBe(false);
    expect(readGuestSession(createSession())).toBeNull();
  });
});

describe("proxy without a password", () => {
  beforeEach(() => vi.stubEnv("APP_PASSWORD", ""));

  it("needs no login on this computer", () => {
    const notes = visit("/notes", undefined, "localhost:3000");
    expect(passes(notes)).toBe(true);
    expect(notes.headers.get("content-security-policy")).toBe("frame-ancestors 'none'; frame-src 'self'");
    expect(notes.headers.get("x-frame-options")).toBe("DENY");
    expect(visit("/lessons/a/raw", undefined, "localhost:3000").headers.get("x-frame-options")).toBeNull();
    expect(visit("/login", undefined, "localhost:3000").headers.get("location")).toBe("https://localhost:3000/");
  });

  it("refuses every other address", () => {
    expect(visit("/").status).toBe(403);
    expect(visit("/api/tasks").status).toBe(403);
  });

  it("does not accept any password", async () => {
    expect((await postPassword("x")).status).toBe(401);
  });
});

describe("login and logout", () => {
  it("sets a protected cookie that works, only for the right password", async () => {
    const wrong = await postPassword("wrong");
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get("set-cookie")).toBeNull();

    const cookie = (await postPassword("correct horse")).headers.get("set-cookie")!;
    expect(cookie).toMatch(/; HttpOnly; Secure; SameSite=Lax$/);
    expect(isValidSession(cookie.match(/=([^;]+)/)?.[1])).toBe(true);
  });

  it("clears the cookie", async () => {
    const response = await logOut(new Request(`https://${HOST}/api/auth/logout`, { method: "POST" }), context);
    expect(response.headers.get("set-cookie")).toContain(`${SESSION_COOKIE}=; Path=/; Max-Age=0`);
  });
});

describe("safeNextPath", () => {
  const origin = `https://${HOST}`;
  it("keeps paths inside the app", () => expect(safeNextPath("/notes?id=1", origin)).toBe("/notes?id=1"));
  it.each([null, "", "//evil.com", "/\\evil.com", "https://evil.com/x", "javascript:alert(1)"])("ignores %s", (next) => {
    expect(safeNextPath(next, origin)).toBe("/");
  });
});
