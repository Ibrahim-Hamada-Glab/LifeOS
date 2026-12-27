import { AsyncLocalStorage } from "node:async_hooks";
// With its extension, because the built MCP server loads shared modules in plain Node.
import { cookies } from "next/headers.js";
import {
  DEFAULT_TIMEZONE,
  parseTimeZone,
  registerTimeZoneReader,
  TIMEZONE_COOKIE,
} from "@/lib/date";

const timeZoneStorage = new AsyncLocalStorage<string>();

registerTimeZoneReader(() => timeZoneStorage.getStore());

/**
 * Fallback IANA timezone when a request carries no `lifeos_tz` cookie (e.g. first visit, MCP, cron).
 * Uses `LIFEOS_TIMEZONE` if configured, defaults to `Africa/Cairo` on Vercel, and matches the host OS
 * timezone locally so local runs and CI tests stay aligned with the machine clock.
 */
export function getServerFallbackTimeZone(): string {
  const configured = parseTimeZone(process.env.LIFEOS_TIMEZONE);
  if (configured) return configured;
  if (process.env.VERCEL) return DEFAULT_TIMEZONE;
  const hostTz = parseTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  return hostTz ?? DEFAULT_TIMEZONE;
}

/** Parses and validates the `lifeos_tz` cookie from a raw HTTP `Cookie` header. */
export function timeZoneFromCookieHeader(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const name = part.slice(0, eqIndex).trim();
    if (name !== TIMEZONE_COOKIE) continue;
    const parsed = parseTimeZone(part.slice(eqIndex + 1));
    if (parsed) return parsed;
  }
  return null;
}

/** Resolves the effective IANA timezone for an incoming Web Fetch `Request`. */
export function timeZoneFromRequest(request: Request): string {
  return timeZoneFromCookieHeader(request.headers.get("cookie")) ?? getServerFallbackTimeZone();
}

/** Runs work inside an explicit per-request IANA timezone scope. */
export function runWithTimeZone<T>(timeZone: string, work: () => T): T {
  const resolved = parseTimeZone(timeZone) ?? getServerFallbackTimeZone();
  return timeZoneStorage.run(resolved, work);
}

/** Reads the `lifeos_tz` cookie from Next.js request cookies, falling back cleanly outside request scopes. */
export async function getRequestTimeZone(): Promise<string> {
  try {
    const store = await cookies();
    const fromCookie = parseTimeZone(store.get(TIMEZONE_COOKIE)?.value);
    if (fromCookie) return fromCookie;
  } catch (error) {
    if (!(error instanceof Error && error.message.includes("outside a request scope"))) {
      throw error;
    }
  }
  return getServerFallbackTimeZone();
}

/** Resolves the request's browser timezone cookie and executes `work` inside that timezone scope. */
export async function withRequestTimeZone<T>(work: (timeZone: string) => Promise<T>): Promise<T> {
  const timeZone = await getRequestTimeZone();
  return timeZoneStorage.run(timeZone, () => work(timeZone));
}
