import { handle, readQuery } from "@/lib/api";
import { journalFilterSchema, listJournalEntries } from "@/services/journal";

export const GET = handle((request) => listJournalEntries(readQuery(request, journalFilterSchema)));
