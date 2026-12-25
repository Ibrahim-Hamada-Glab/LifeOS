export type TaskStatus = "todo" | "in_progress" | "done";
export type TaskPriority = "low" | "medium" | "high";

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
  createdAt: string;
  updatedAt: string;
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

export const KANBAN_COLUMNS: { id: TaskStatus; label: string; dotClass: string }[] = [
  { id: "todo", label: "To Do", dotClass: "bg-slate-400" },
  { id: "in_progress", label: "Doing", dotClass: "bg-indigo-500" },
  { id: "done", label: "Done", dotClass: "bg-emerald-500" },
];

export const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: "To Do",
  in_progress: "Doing",
  done: "Done",
};

export const PRIORITY_META: Record<TaskPriority, { label: string; badgeClass: string; dotClass: string }> = {
  high: {
    label: "High",
    badgeClass: "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300",
    dotClass: "bg-rose-500",
  },
  medium: {
    label: "Medium",
    badgeClass: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    dotClass: "bg-amber-500",
  },
  low: {
    label: "Low",
    badgeClass: "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300",
    dotClass: "bg-sky-500",
  },
};

export function formatShortDueDate(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(new Date(y, m - 1, d));
}
