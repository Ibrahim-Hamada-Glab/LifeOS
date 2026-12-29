import { AsyncLocalStorage } from "node:async_hooks";
// With its extension, because the built MCP server loads it as a plain Node module.
import { cookies } from "next/headers.js";
import { OWNER_TENANT } from "@/db/schema";
import { GUEST_COOKIE, SESSION_COOKIE, isAuthEnabled, isValidSession, readGuestSession } from "@/lib/auth";
import { GuestNotAllowedError, NotLoggedInError } from "@/services/errors";

const override = new AsyncLocalStorage<string>();

/** Runs work for one tenant, whatever the current request says. */
export const runAsTenant = <T>(tenantId: string, work: () => T): T => override.run(tenantId, work);

export type CookieReader = { get(name: string): { value: string } | undefined };

/** The owner wins when a browser holds both cookies. Null means nobody is logged in. */
export function tenantFromCookies(store: CookieReader): string | null {
  if (!isAuthEnabled() || isValidSession(store.get(SESSION_COOKIE)?.value)) return OWNER_TENANT;
  return readGuestSession(store.get(GUEST_COOKIE)?.value);
}

/** The cookies of the current request, or null when no request exists, as in the local MCP server and scripts. */
async function requestCookies(): Promise<CookieReader | null> {
  try {
    return await cookies();
  } catch (error) {
    // Any other error must not be read as "no request", because that would open the owner's data.
    if (error instanceof Error && error.message.includes("outside a request scope")) return null;
    throw error;
  }
}

/** Whose data the current work may touch, or null for a visitor who is not logged in. */
export async function findTenantId(): Promise<string | null> {
  const forced = override.getStore();
  if (forced) return forced;
  if (!isAuthEnabled()) return OWNER_TENANT;
  const store = await requestCookies();
  return store ? tenantFromCookies(store) : OWNER_TENANT;
}

export async function getTenantId(): Promise<string> {
  const tenantId = await findTenantId();
  if (!tenantId) throw new NotLoggedInError();
  return tenantId;
}

export const isGuest = async () => (await getTenantId()) !== OWNER_TENANT;

/** Stops guests from using features that spend the owner's resources or reach the owner's data. */
export async function requireOwner(): Promise<void> {
  if (await isGuest()) throw new GuestNotAllowedError();
}

/** The current guest's id. Refuses the owner. */
export async function requireGuest(): Promise<string> {
  const tenantId = await getTenantId();
  if (tenantId === OWNER_TENANT) throw new NotLoggedInError();
  return tenantId;
}
