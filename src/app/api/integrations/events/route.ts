import { z } from "zod";
import { handle, readQuery } from "@/lib/api";
import { listCalendarEvents } from "@/services/integrations/calendar-events";
import { dateSchema } from "@/services/validation";

const rangeSchema = z.strictObject({ from: dateSchema, to: dateSchema });

export const GET = handle((request) => {
  const { from, to } = readQuery(request, rangeSchema);
  return listCalendarEvents(from, to);
});
