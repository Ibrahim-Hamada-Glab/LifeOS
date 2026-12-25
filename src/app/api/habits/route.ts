import { handle, readBody } from "@/lib/api";
import { createHabit, createHabitSchema, listHabits } from "@/services/habits";

export const GET = handle(() => listHabits());
export const POST = handle(async (request) => createHabit(await readBody(request, createHabitSchema)), 201);
