import type { TaskStatus } from "./types";

export type OrderableTask = {
  id: string;
  status: TaskStatus;
  order: number;
};

export type TaskOrderPatch = {
  id: string;
  status: TaskStatus;
  order: number;
};

export const ORDER_STEP = 1024;

/**
 * Computes the minimal status/order patches to place `movingId` inside `targetStatus`
 * directly before `beforeTaskId` (or at the end of the column when `beforeTaskId` is null).
 *
 * Uses midpoint spacing between neighbors so almost every drag requires a single PATCH,
 * falling back to full column rebalancing only when adjacent order values collide.
 */
export function reorderKanbanColumn<T extends OrderableTask>(
  tasks: readonly T[],
  movingId: string,
  targetStatus: TaskStatus,
  beforeTaskId: string | null,
): { nextTasks: T[]; patches: TaskOrderPatch[] } {
  const moving = tasks.find((t) => t.id === movingId);
  if (!moving) return { nextTasks: [...tasks], patches: [] };

  const dest = tasks
    .filter((t) => t.status === targetStatus && t.id !== movingId)
    .sort((a, b) => a.order - b.order);

  let insertIndex = dest.length;
  if (beforeTaskId !== null) {
    const idx = dest.findIndex((t) => t.id === beforeTaskId);
    if (idx >= 0) insertIndex = idx;
  }

  const prev = insertIndex > 0 ? dest[insertIndex - 1] : null;
  const next = insertIndex < dest.length ? dest[insertIndex] : null;

  let singleOrder: number | null = null;
  if (!prev && !next) {
    singleOrder = ORDER_STEP;
  } else if (!prev && next) {
    singleOrder = next.order - ORDER_STEP;
  } else if (prev && !next) {
    singleOrder = prev.order + ORDER_STEP;
  } else if (prev && next && next.order - prev.order > 1) {
    singleOrder = Math.floor((prev.order + next.order) / 2);
  }

  if (singleOrder !== null) {
    const unchanged = moving.status === targetStatus && moving.order === singleOrder;
    const patches: TaskOrderPatch[] = unchanged ? [] : [{ id: moving.id, status: targetStatus, order: singleOrder }];
    const nextTasks = tasks.map((t) =>
      t.id === moving.id ? { ...t, status: targetStatus, order: singleOrder } : t,
    );
    return { nextTasks, patches };
  }

  // Adjacent order collision: rebalance the destination column with ORDER_STEP spacing
  const reordered = [
    ...dest.slice(0, insertIndex),
    { ...moving, status: targetStatus },
    ...dest.slice(insertIndex),
  ].map((t, idx) => ({ ...t, order: (idx + 1) * ORDER_STEP }));

  const updatedById = new Map(reordered.map((t) => [t.id, t]));
  const patches: TaskOrderPatch[] = [];
  for (const item of reordered) {
    const orig = tasks.find((t) => t.id === item.id);
    if (!orig || orig.status !== item.status || orig.order !== item.order) {
      patches.push({ id: item.id, status: item.status, order: item.order });
    }
  }

  const nextTasks = tasks.map((t) => updatedById.get(t.id) ?? t);
  return { nextTasks, patches };
}
