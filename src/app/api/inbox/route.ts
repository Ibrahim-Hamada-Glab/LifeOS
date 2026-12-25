import { handle, readBody, readQuery } from "@/lib/api";
import { createInboxItem, createInboxItemSchema, inboxFilterSchema, listInboxItems } from "@/services/inbox";

export const GET = handle((request) => listInboxItems(readQuery(request, inboxFilterSchema)));
export const POST = handle(async (request) => createInboxItem(await readBody(request, createInboxItemSchema)), 201);
