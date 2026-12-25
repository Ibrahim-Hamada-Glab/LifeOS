import { handle, readBody, readQuery } from "@/lib/api";
import { createHabit, createHabitSchema, listHabits } from "@/services/habits";
import { pagingSchema } from "@/services/validation";

export const GET = handle((request) => listHabits(readQuery(request, pagingSchema)));
export const POST = handle(async (request) => createHabit(await readBody(request, createHabitSchema)), 201);
