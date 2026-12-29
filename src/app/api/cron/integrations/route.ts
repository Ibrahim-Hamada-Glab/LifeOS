import { OWNER_TENANT } from "@/db/schema";
import { handle } from "@/lib/api";
import { hasCronSecret } from "@/lib/auth";
import { runAsTenant } from "@/lib/tenant";
import { NotLoggedInError } from "@/services/errors";
import { sendScheduledBriefing } from "@/services/integrations/teams-outbound";

export const dynamic = "force-dynamic";

/** Called every morning by Vercel, see vercel.json. */
export const GET = handle(async (request) => {
  if (!hasCronSecret(request.headers.get("authorization"))) throw new NotLoggedInError();
  return runAsTenant(OWNER_TENANT, sendScheduledBriefing);
});
