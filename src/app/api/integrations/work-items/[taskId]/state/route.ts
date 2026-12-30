import { handle, readBody } from "@/lib/api";
import {
  getWorkItemStateTransitions,
  updateWorkItemState,
  updateWorkItemStateSchema,
} from "@/services/integrations/work-items";

type Params = { taskId: string };

export const GET = handle<Params>((_request, { taskId }) => getWorkItemStateTransitions(taskId));
export const PATCH = handle<Params>(async (request, { taskId }) =>
  updateWorkItemState(taskId, await readBody(request, updateWorkItemStateSchema)),
);
