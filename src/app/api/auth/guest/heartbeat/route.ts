import { handle } from "@/lib/api";
import { requireGuest } from "@/lib/tenant";
import { keepGuest } from "@/services/guests";

export const POST = handle(async () => keepGuest(await requireGuest()));
