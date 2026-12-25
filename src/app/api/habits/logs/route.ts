import { handle, readBody, readQuery } from "@/lib/api";
import { habitLogRangeSchema, habitLogSchema, listHabitLogs, setHabitLog } from "@/services/habits";

export const GET = handle((request) => listHabitLogs(readQuery(request, habitLogRangeSchema)));
export const PUT = handle(async (request) => setHabitLog(await readBody(request, habitLogSchema)));
