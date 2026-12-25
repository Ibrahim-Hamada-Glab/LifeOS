import { handle, readBody, readQuery } from "@/lib/api";
import { createTag, createTagSchema, listTags } from "@/services/tags";
import { pagingSchema } from "@/services/validation";

export const GET = handle((request) => listTags(readQuery(request, pagingSchema)));
export const POST = handle(async (request) => createTag(await readBody(request, createTagSchema)), 201);
