import { handle } from "@/lib/api";
import { hasCronSecret } from "@/lib/auth";
import { NotLoggedInError } from "@/services/errors";
import { purgeEndedGuests } from "@/services/guests";

export const dynamic = "force-dynamic";

/** Called daily by Vercel, see vercel.json. New guests also trigger this cleanup. */
export const GET = handle(async (request) => {
  if (!hasCronSecret(request.headers.get("authorization"))) throw new NotLoggedInError();
  await purgeEndedGuests();
});
