import { OWNER_TENANT } from "@/db/schema";
import { handle, readBody } from "@/lib/api";
import { runAsTenant } from "@/lib/tenant";
import { assertWebhookToken, captureWebhookItem, webhookPayloadSchema } from "@/services/integrations/webhook";

export const dynamic = "force-dynamic";

/** Power Automate posts flagged emails and Teams messages here. They always land in the Inbox. */
export const POST = handle((request) =>
  // The secret belongs to the owner, whatever cookies the request carries.
  runAsTenant(OWNER_TENANT, async () => {
    await assertWebhookToken(request.headers.get("authorization"));
    const result = await captureWebhookItem(await readBody(request, webhookPayloadSchema));
    return Response.json(result, { status: result.status === "created" ? 201 : 200 });
  }),
);
