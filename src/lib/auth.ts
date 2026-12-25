import { createHash, createHmac, scryptSync, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "lifeos_session";
export const SESSION_SECONDS = 30 * 24 * 60 * 60;

/** Used when AUTH_SECRET is not set. The signing key then depends on the password alone. */
const DEFAULT_SALT = "lifeos-session";

/** The login is on only when APP_PASSWORD is set. */
export const isAuthEnabled = () => Boolean(process.env.APP_PASSWORD);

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

const sign = (expiresAt: string) => createHmac("sha256", signingKey()).update(expiresAt).digest("base64url");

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

/** A Set-Cookie value. Browsers also accept Secure cookies on http://localhost. */
export function sessionCookie(value: string, maxAge: number): string {
  return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

/** Checks an `Authorization: Bearer <MCP_API_KEY>` header. Without a configured key, nothing is accepted. */
export function hasMcpKey(authorization: string | null): boolean {
  const expected = process.env.MCP_API_KEY;
  const given = authorization?.match(/^Bearer\s+(\S+)\s*$/i)?.[1];
  return Boolean(expected && given) && secretsMatch(given!, expected!);
}
