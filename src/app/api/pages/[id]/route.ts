import { handle, readBody } from "@/lib/api";
import { deletePage, getPage, updatePage, updatePageSchema } from "@/services/pages";

type Params = { id: string };

export const GET = handle<Params>((_request, { id }) => getPage(id));
export const PATCH = handle<Params>(async (request, { id }) => updatePage(id, await readBody(request, updatePageSchema)));
export const DELETE = handle<Params>((_request, { id }) => deletePage(id));
