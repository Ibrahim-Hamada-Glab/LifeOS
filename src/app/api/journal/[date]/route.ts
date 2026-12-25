import { handle, readBody } from "@/lib/api";
import { deleteJournalEntry, getJournalEntry, saveJournalEntry, saveJournalSchema } from "@/services/journal";
import { dateSchema } from "@/services/validation";

type Params = { date: string };

export const GET = handle<Params>((_request, { date }) => getJournalEntry(dateSchema.parse(date)));
export const PUT = handle<Params>(async (request, { date }) =>
  saveJournalEntry(dateSchema.parse(date), await readBody(request, saveJournalSchema)),
);
export const DELETE = handle<Params>((_request, { date }) => deleteJournalEntry(dateSchema.parse(date)));
