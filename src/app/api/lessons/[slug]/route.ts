import { handle } from "@/lib/api";
import { deleteLesson } from "@/services/lessons";

export const DELETE = handle<{ slug: string }>((_request, { slug }) => deleteLesson(slug));
