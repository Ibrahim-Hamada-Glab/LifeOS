import { createHash, createHmac, scryptSync, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "lifeos_session";
export const GUEST_COOKIE = "lifeos_guest";
export const SESSION_SECONDS = 30 * 24 * 60 * 60;

/** Used when AUTH_SECRET is not set. The signing key then depends on the password alone. */
const DEFAULT_SALT = "lifeos-session";

/** The login is on only when APP_PASSWORD is set. */
export const isAuthEnabled = () => Boolean(process.env.APP_PASSWORD);

/** Guests need the login, because without it every visitor is the owner. */
export const isGuestModeEnabled = () => isAuthEnabled() && process.env.GUEST_MODE === "1";

const sha256 = (value: string) => createHash("sha256").update(value).digest();

/** Compares in constant time, so response times do not reveal the secret. */
export const secretsMatch = (given: string, expected: string) => timingSafeEqual(sha256(given), sha256(expected));

export function isCorrectPassword(given: string): boolean {
  const expected = process.env.APP_PASSWORD;
  return Boolean(expected) && secretsMatch(given, expected!);
}

let cachedKey: { password: string; salt: string; key: Buffer } | undefined;

/** Includes the password, so changing it logs out every device. Slow to derive on purpose, so it is kept. */
function signingKey(): Buffer {
  const password = process.env.APP_PASSWORD;
  if (!password) throw new Error("APP_PASSWORD is not set");
  const salt = process.env.AUTH_SECRET || DEFAULT_SALT;
  if (cachedKey?.password !== password || cachedKey.salt !== salt) {
    cachedKey = { password, salt, key: scryptSync(password, salt, 32) };
  }
  return cachedKey.key;
}

const sign = (value: string) => createHmac("sha256", signingKey()).update(value).digest("base64url");

/** A session is its expiry time and a signature. Nothing is stored on the server. */
export function createSession(now = Date.now()): string {
  const expiresAt = String(now + SESSION_SECONDS * 1000);
  return `${expiresAt}.${sign(expiresAt)}`;
}

export function isValidSession(session: string | undefined, now = Date.now()): boolean {
  const [expiresAt, signature, ...rest] = session?.split(".") ?? [];
  if (!expiresAt || !signature || rest.length > 0) return false;
  return secretsMatch(signature, sign(expiresAt)) && Number(expiresAt) > now;
}

/** Signed with a prefix, so a guest's signature can never pass as an owner's. */
const signGuest = (id: string) => sign(`guest:${id}`);

export const createGuestSession = (id: string) => `${id}.${signGuest(id)}`;

/** The guest's id, or null when the cookie is missing or forged, or guest mode is off. */
export function readGuestSession(session: string | undefined): string | null {
  if (!isGuestModeEnabled()) return null;
  const [id, signature, ...rest] = session?.split(".") ?? [];
  if (!id || !signature || rest.length > 0) return null;
  return secretsMatch(signature, signGuest(id)) ? id : null;
}

/** Identifies an address without storing it. */
export const hashAddress = (address: string) => sign(`address:${address}`);

/** A Set-Cookie value. Browsers also accept Secure cookies on http://localhost. */
export function sessionCookie(value: string, maxAge: number): string {
  return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

/** Without a Max-Age the browser forgets the cookie when it closes. */
export function guestCookie(value: string, maxAge?: number): string {
  const lifetime = maxAge === undefined ? "" : ` Max-Age=${maxAge};`;
  return `${GUEST_COOKIE}=${value}; Path=/;${lifetime} HttpOnly; Secure; SameSite=Lax`;
}

/** Checks an `Authorization: Bearer <secret>` header. Without a configured secret, nothing is accepted. */
export function hasBearer(authorization: string | null, expected: string | undefined): boolean {
  const given = authorization?.match(/^Bearer\s+(\S+)\s*$/i)?.[1];
  return Boolean(expected && given) && secretsMatch(given!, expected!);
}

export const hasMcpKey = (authorization: string | null) => hasBearer(authorization, process.env.MCP_API_KEY);
/** Vercel sends CRON_SECRET with every scheduled request. */
export const hasCronSecret = (authorization: string | null) => hasBearer(authorization, process.env.CRON_SECRET);
