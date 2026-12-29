import { NextResponse, type NextRequest } from "next/server";
import { GUEST_COOKIE, SESSION_COOKIE, isAuthEnabled, isValidSession, readGuestSession } from "@/lib/auth";
import { isLocalHost } from "@/lib/host";
import { isLessonRawPath } from "@/lib/lesson";

const LOGIN_PATH = "/login";
/** Checks its own API key, because AI agents cannot log in. */
const MCP_PATH = "/api/mcp";
/** The webhook and the cron jobs check their own Bearer tokens, because their callers cannot log in. */
const PUBLIC_PATHS = new Set([
  MCP_PATH,
  "/api/integrations/webhook",
  "/api/auth/login",
  "/api/auth/guest",
  "/api/cron/guests",
  "/api/cron/integrations",
  "/favicon.svg",
]);
/** Refused for guests. The routes check this again themselves. */
const OWNER_PREFIXES = ["/api/chat", "/api/backup", "/api/uploads", "/uploads", "/api/lessons", "/lessons", "/api/integrations"];
/** Scripts, styles and fonts, which hold no data. The dev server also needs its own /_next/ paths. */
const ASSET_PREFIX = process.env.NODE_ENV === "development" ? "/_next/" : "/_next/static/";
/**
 * Delivered on every LifeOS page (not /lessons/<slug>/raw, which sets its own CSP).
 * Keeps sandboxed lessons from navigating their frame to external sites (even after SPA navigation)
 * and stops any page—including a sandboxed lesson—from framing LifeOS itself.
 */
const APP_FRAME_CSP = "frame-ancestors 'none'; frame-src 'self'";

function pass(pathname: string): NextResponse {
  const response = NextResponse.next();
  if (!pathname.startsWith("/api/") && !pathname.startsWith(ASSET_PREFIX) && !isLessonRawPath(pathname)) {
    response.headers.set("Content-Security-Policy", APP_FRAME_CSP);
    response.headers.set("X-Frame-Options", "DENY");
  }
  return response;
}

/**
 * Next.js 16 calls middleware "proxy", so this file is what used to be middleware.ts.
 *
 * With APP_PASSWORD, everything needs a login. Without it there is no login, so LifeOS only answers
 * requests addressed to this computer. That also stops DNS rebinding, where a website points its own
 * domain at 127.0.0.1 to read local data.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const redirectTo = (path: string) => NextResponse.redirect(new URL(path, request.url));

  if (!isAuthEnabled()) {
    if (pathname !== MCP_PATH && !isLocalHost(request.headers.get("host"))) {
      const error = "LifeOS only accepts requests from this computer. Set APP_PASSWORD to open it from anywhere";
      return NextResponse.json({ error }, { status: 403 });
    }
    return pathname === LOGIN_PATH ? redirectTo("/") : pass(pathname);
  }

  if (PUBLIC_PATHS.has(pathname) || pathname.startsWith(ASSET_PREFIX)) return pass(pathname);

  const loggedIn = isValidSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (pathname === LOGIN_PATH) return loggedIn ? redirectTo("/") : pass(pathname);
  if (loggedIn) return pass(pathname);
  if (readGuestSession(request.cookies.get(GUEST_COOKIE)?.value)) {
    if (!OWNER_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) return pass(pathname);
    return NextResponse.json({ error: "This is not available for guest users" }, { status: 403 });
  }
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Log in to continue" }, { status: 401 });
  return redirectTo(pathname === "/" ? LOGIN_PATH : `${LOGIN_PATH}?${new URLSearchParams({ next: pathname + search })}`);
}
