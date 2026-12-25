import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { handle, readBody } from "@/lib/api";
import { SESSION_SECONDS, createSession, isCorrectPassword, sessionCookie } from "@/lib/auth";

const MAX_PASSWORD = 500;
/** Slows down password guessing. */
const WRONG_PASSWORD_DELAY_MS = 500;

const loginSchema = z.strictObject({ password: z.string().min(1).max(MAX_PASSWORD) });

export const POST = handle(async (request) => {
  const { password } = await readBody(request, loginSchema);
  if (!isCorrectPassword(password)) {
    await wait(WRONG_PASSWORD_DELAY_MS);
    return Response.json({ error: "Wrong password", code: "wrongPassword" }, { status: 401 });
  }
  return Response.json({ ok: true }, { headers: { "Set-Cookie": sessionCookie(createSession(), SESSION_SECONDS) } });
});
