import { handle, readBody } from "@/lib/api";
import { deleteTag, updateTag, updateTagSchema } from "@/services/tags";

type Params = { id: string };

export const PATCH = handle<Params>(async (request, { id }) => updateTag(id, await readBody(request, updateTagSchema)));
export const DELETE = handle<Params>((_request, { id }) => deleteTag(id));
