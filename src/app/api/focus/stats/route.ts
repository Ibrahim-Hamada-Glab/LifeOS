import { handle, readQuery } from "@/lib/api";
import { focusStatsQuerySchema, getFocusStats } from "@/services/focus";

export const GET = handle((request) => {
  const { date } = readQuery(request, focusStatsQuerySchema);
  return getFocusStats(date);
});
