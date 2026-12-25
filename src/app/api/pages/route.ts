import { handle, readBody, readQuery } from "@/lib/api";
import { createPage, createPageSchema, listPages, pageFilterSchema } from "@/services/pages";

export const GET = handle((request) => listPages(readQuery(request, pageFilterSchema)));
export const POST = handle(async (request) => createPage(await readBody(request, createPageSchema)), 201);
