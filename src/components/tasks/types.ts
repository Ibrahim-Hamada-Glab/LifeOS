export type TaskStatus = "todo" | "in_progress" | "done";
export type TaskPriority = "low" | "medium" | "high";
export type TaskRecurrenceRule = "none" | "daily" | "weekly" | "monthly";

export type TaskItem = {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
  tags: string[];
  projectId: string | null;
  order: number;
  recurrenceRule: TaskRecurrenceRule;
  recurrenceInterval: number;
  totalFocusMinutes: number;
  createdAt: string;
  updatedAt: string;
};

export type TaskPatchResponse = TaskItem & {
  nextOccurrence?: TaskItem;
};

export type TaskProjectOption = {
  id: string;
  title: string;
  color: string;
};

export type TaskTagOption = {
  id: string;
  name: string;
  color: string;
};

export type StatusLabelKey = `status.${TaskStatus}`;
export type PriorityLabelKey = `priority.${TaskPriority}`;

export const KANBAN_COLUMNS: { id: TaskStatus; labelKey: StatusLabelKey; dotClass: string }[] = [
  { id: "todo", labelKey: "status.todo", dotClass: "bg-slate-400" },
  { id: "in_progress", labelKey: "status.in_progress", dotClass: "bg-indigo-500" },
  { id: "done", labelKey: "status.done", dotClass: "bg-emerald-500" },
];

export const STATUS_LABEL_KEYS: Record<TaskStatus, StatusLabelKey> = {
  todo: "status.todo",
  in_progress: "status.in_progress",
  done: "status.done",
};

export const RECURRENCE_RULES: TaskRecurrenceRule[] = ["none", "daily", "weekly", "monthly"];

export const PRIORITY_META: Record<TaskPriority, { labelKey: PriorityLabelKey; badgeClass: string; dotClass: string }> =
  {
    high: {
      labelKey: "priority.high",
      badgeClass: "border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-300",
      dotClass: "bg-rose-500",
    },
    medium: {
      labelKey: "priority.medium",
      badgeClass: "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300",
      dotClass: "bg-amber-500",
    },
    low: {
      labelKey: "priority.low",
      badgeClass: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
      dotClass: "bg-sky-500",
    },
  };
