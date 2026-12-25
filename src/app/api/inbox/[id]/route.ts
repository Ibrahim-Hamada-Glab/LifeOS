import { handle, readBody } from "@/lib/api";
import { deleteInboxItem, getInboxItem, updateInboxItem, updateInboxItemSchema } from "@/services/inbox";

type Params = { id: string };

export const GET = handle<Params>((_request, { id }) => getInboxItem(id));
export const PATCH = handle<Params>(async (request, { id }) => updateInboxItem(id, await readBody(request, updateInboxItemSchema)));
export const DELETE = handle<Params>((_request, { id }) => deleteInboxItem(id));
