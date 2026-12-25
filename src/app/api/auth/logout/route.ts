import { OWNER_TENANT } from "@/db/schema";
import { handle } from "@/lib/api";
import { guestCookie, sessionCookie } from "@/lib/auth";
import { findTenantId } from "@/lib/tenant";
import { deleteGuest } from "@/services/guests";

/** Logs out. A guest's data is removed right away. */
export const POST = handle(async () => {
  const tenantId = await findTenantId();
  if (tenantId && tenantId !== OWNER_TENANT) await deleteGuest(tenantId);
  const headers = new Headers();
  headers.append("Set-Cookie", sessionCookie("", 0));
  headers.append("Set-Cookie", guestCookie("", 0));
  return new Response(null, { status: 204, headers });
});
