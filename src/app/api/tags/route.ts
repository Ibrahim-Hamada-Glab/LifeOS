import { handle, readBody } from "@/lib/api";
import { createTag, createTagSchema, listTags } from "@/services/tags";

export const GET = handle(() => listTags());
export const POST = handle(async (request) => createTag(await readBody(request, createTagSchema)), 201);
