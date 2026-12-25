import { handle, readBody, readQuery } from "@/lib/api";
import { createFocusSession, createFocusSessionSchema, focusFilterSchema, listFocusSessions } from "@/services/focus";

export const GET = handle((request) => listFocusSessions(readQuery(request, focusFilterSchema)));
export const POST = handle(async (request) => createFocusSession(await readBody(request, createFocusSessionSchema)), 201);
