import { handle, readBody, readQuery } from "@/lib/api";
import { habitLogSchema, listHabitLogs, setHabitLog } from "@/services/habits";
import { dateRangeSchema } from "@/services/validation";

export const GET = handle((request) => listHabitLogs(readQuery(request, dateRangeSchema)));
export const PUT = handle(async (request) => setHabitLog(await readBody(request, habitLogSchema)));
