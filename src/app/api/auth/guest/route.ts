import { cookies } from "next/headers";
import { z } from "zod";
import { OWNER_TENANT } from "@/db/schema";
import { handle, readBody } from "@/lib/api";
import { createGuestSession, guestCookie, hashAddress, isGuestModeEnabled } from "@/lib/auth";
import { tenantFromCookies } from "@/lib/tenant";
import { NotFoundError } from "@/services/errors";
import { createGuest, isGuestActive } from "@/services/guests";

/** Vercel sets this header itself, so visitors cannot choose its value there. */
const addressOf = (request: Request) => request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";

/** Starts a guest, or continues the one this browser already has. */
export const POST = handle(async (request) => {
  if (!isGuestModeEnabled()) throw new NotFoundError("Guest mode");
  await readBody(request, z.strictObject({}));
  const current = tenantFromCookies(await cookies());
  if (current === OWNER_TENANT || (current && (await isGuestActive(current)))) return { ok: true };

  const id = await createGuest(hashAddress(addressOf(request)));
  return Response.json({ ok: true }, { headers: { "Set-Cookie": guestCookie(createGuestSession(id)) } });
});
