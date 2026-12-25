import { handle, readQuery } from "@/lib/api";
import { listJournalEntries } from "@/services/journal";
import { dateRangeSchema } from "@/services/validation";

export const GET = handle((request) => listJournalEntries(readQuery(request, dateRangeSchema)));
