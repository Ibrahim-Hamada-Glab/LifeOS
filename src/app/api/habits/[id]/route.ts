import { handle, readBody } from "@/lib/api";
import { deleteHabit, getHabit, updateHabit, updateHabitSchema } from "@/services/habits";

type Params = { id: string };

export const GET = handle<Params>((_request, { id }) => getHabit(id));
export const PATCH = handle<Params>(async (request, { id }) => updateHabit(id, await readBody(request, updateHabitSchema)));
export const DELETE = handle<Params>((_request, { id }) => deleteHabit(id));
