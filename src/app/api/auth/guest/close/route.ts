import { handle } from "@/lib/api";
import { requireGuest } from "@/lib/tenant";
import { markGuestClosed } from "@/services/guests";

/** Sent by the browser when a guest's page goes away. */
export const POST = handle(async () => markGuestClosed(await requireGuest()));
