import { handle, readBody } from "@/lib/api";
import { createPage, createPageSchema, listPages } from "@/services/pages";

export const GET = handle(() => listPages());
export const POST = handle(async (request) => createPage(await readBody(request, createPageSchema)), 201);
