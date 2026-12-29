// With its extension, like the other modules that read cookies.
import { cookies } from "next/headers.js";
import { z } from "zod";
import { OWNER_TENANT } from "@/db/schema";
import { loginLanguageFrom } from "@/i18n/login-language";
import { handle, readBody } from "@/lib/api";
import { createGuestSession, guestCookie, hashAddress, isGuestModeEnabled } from "@/lib/auth";
import { findTenantId } from "@/lib/tenant";
import { NotFoundError } from "@/services/errors";
import { createGuest, isGuestActive } from "@/services/guests";

/** Only Vercel is known to set this header itself. Anywhere else, visitors could choose its value. */
function hashedAddressOf(request: Request): string | null {
  const address = process.env.VERCEL ? request.headers.get("x-forwarded-for")?.split(",")[0].trim() : undefined;
  return address ? hashAddress(address) : null;
}

/** Starts a guest, or continues the one this browser already has. */
export const POST = handle(async (request) => {
  if (!isGuestModeEnabled()) throw new NotFoundError("Guest mode");
  await readBody(request, z.strictObject({}));
  const current = await findTenantId();
  if (current === OWNER_TENANT || (current && (await isGuestActive(current)))) return { ok: true };

  const id = await createGuest(hashedAddressOf(request), loginLanguageFrom(await cookies()));
  return Response.json({ ok: true }, { headers: { "Set-Cookie": guestCookie(createGuestSession(id)) } });
});
