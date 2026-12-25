"use client";

import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Circle,
  Columns3,
  List,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { registerTag } from "@/components/dashboard/ui-utils";
import { useShell } from "@/components/shell/shell-context";
import { apiFetch, fetchAll } from "@/lib/client-api";
import { KanbanBoard } from "./kanban-board";
import { reorderKanbanColumn } from "./kanban-order";
import { TaskEditModal } from "./task-modal";
import {
  formatShortDueDate,
  PRIORITY_META,
  STATUS_LABELS,
  type TaskItem,
  type TaskPriority,
  type TaskProjectOption,
  type TaskStatus,
  type TaskTagOption,
} from "./types";

type DateScope = "all" | "today" | "upcoming" | "overdue";
type ViewMode = "list" | "kanban";

export function TasksWorkspace({
  today,
  initialTasks,
  initialProjects,
  initialTags,
  initialEditId,
  initialTagFilter,
  initialProjectFilter,
  initialView,
}: {
  today: string;
  initialTasks: TaskItem[];
  initialProjects: TaskProjectOption[];
  initialTags: TaskTagOption[];
  initialEditId: string | null;
  initialTagFilter: string;
  initialProjectFilter: string;
  initialView: ViewMode;
}) {
  const { notify } = useShell();
  const quickTitleId = useId();
  const quickDueId = useId();
  const quickPriorityId = useId();
  const quickProjectId = useId();

  const [tasks, setTasks] = useState<TaskItem[]>(initialTasks);
  const [projects, setProjects] = useState<TaskProjectOption[]>(initialProjects);
  const [allTags, setAllTags] = useState<TaskTagOption[]>(initialTags);

  const [view, setView] = useState<ViewMode>(initialView);
  const [dateScope, setDateScope] = useState<DateScope>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [priorityFilter, setPriorityFilter] = useState<string>("all");
  const [projectFilter, setProjectFilter] = useState<string>(initialProjectFilter);
  const [tagFilter, setTagFilter] = useState<string>(initialTagFilter);
  const [searchQuery, setSearchQuery] = useState("");

  // Quick-add bar state
  const [newTitle, setNewTitle] = useState("");
  const [newPriority, setNewPriority] = useState<TaskPriority>("medium");
  const [newDueDate, setNewDueDate] = useState("");
  const [newProjectId, setNewProjectId] = useState(initialProjectFilter);
  const [creating, setCreating] = useState(false);

  // Edit modal state
  const [editingTaskId, setEditingTaskId] = useState<string | null>(initialEditId);

  useEffect(() => setTasks(initialTasks), [initialTasks]);
  useEffect(() => setProjects(initialProjects), [initialProjects]);
  useEffect(() => setAllTags(initialTags), [initialTags]);
  useEffect(() => {
    if (initialEditId) setEditingTaskId(initialEditId);
  }, [initialEditId]);
  useEffect(() => {
    if (initialTagFilter) setTagFilter(initialTagFilter);
  }, [initialTagFilter]);
  useEffect(() => {
    if (initialProjectFilter) setProjectFilter(initialProjectFilter);
  }, [initialProjectFilter]);

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const availableTagNames = useMemo(() => {
    const set = new Set<string>(allTags.map((t) => t.name));
    for (const task of tasks) {
      for (const tag of task.tags) set.add(tag);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [allTags, tasks]);

  const counts = useMemo(() => {
    let todayCount = 0;
    let upcomingCount = 0;
    let overdueCount = 0;
    for (const t of tasks) {
      if (!t.dueDate) continue;
      if (t.dueDate === today) todayCount += 1;
      else if (t.dueDate > today && t.status !== "done") upcomingCount += 1;
      else if (t.dueDate < today && t.status !== "done") overdueCount += 1;
    }
    return { all: tasks.length, today: todayCount, upcoming: upcomingCount, overdue: overdueCount };
  }, [tasks, today]);

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tasks.filter((task) => {
      if (dateScope === "today" && task.dueDate !== today) return false;
      if (dateScope === "upcoming" && !(task.dueDate !== null && task.dueDate > today && task.status !== "done")) {
        return false;
      }
      if (dateScope === "overdue" && !(task.dueDate !== null && task.dueDate < today && task.status !== "done")) {
        return false;
      }
      // Only apply statusFilter in List view so hidden filters never hide Kanban columns
      if (view === "list" && statusFilter !== "all" && task.status !== statusFilter) return false;
      if (priorityFilter !== "all" && task.priority !== priorityFilter) return false;
      if (projectFilter && task.projectId !== projectFilter) return false;
      if (tagFilter && !task.tags.includes(tagFilter)) return false;
      if (
        q &&
        !task.title.toLowerCase().includes(q) &&
        !task.description.toLowerCase().includes(q) &&
        !task.tags.some((t) => t.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [tasks, dateScope, today, view, statusFilter, priorityFilter, projectFilter, tagFilter, searchQuery]);

  const editingTask = useMemo(
    () => (editingTaskId ? tasks.find((t) => t.id === editingTaskId) ?? null : null),
    [tasks, editingTaskId],
  );

  const ensureTagRegistered = useCallback(
    async (name: string) => {
      if (allTags.some((t) => t.name.toLowerCase() === name.toLowerCase())) return;
      try {
        const created = await registerTag(name);
        if (created) {
          setAllTags((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
        }
      } catch (cause) {
        notify(cause instanceof Error ? cause.message : "Could not register tag globally.");
      }
    },
    [allTags, notify],
  );

  async function handleQuickAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = newTitle.trim();
    if (!trimmed || creating) return;
    setCreating(true);
    try {
      const created = await apiFetch<TaskItem>("/api/tasks", {
        method: "POST",
        body: {
          title: trimmed,
          priority: newPriority,
          dueDate: newDueDate || (dateScope === "today" ? today : null),
          projectId: newProjectId || null,
          tags: tagFilter ? [tagFilter] : [],
        },
      });
      setTasks((prev) => [...prev, created]);
      setNewTitle("");
      notify("Task added");
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "Could not add task.");
    } finally {
      setCreating(false);
    }
  }

  async function handleColumnQuickAdd(status: TaskStatus, title: string): Promise<boolean> {
    try {
      const created = await apiFetch<TaskItem>("/api/tasks", {
        method: "POST",
        body: {
          title,
          status,
          projectId: projectFilter || null,
          tags: tagFilter ? [tagFilter] : [],
        },
      });
      setTasks((prev) => [...prev, created]);
      notify("Task added");
      return true;
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "Could not add task.");
      return false;
    }
  }

  async function handleSaveTask(id: string, patch: Partial<TaskItem>) {
    const updated = await apiFetch<TaskItem>(`/api/tasks/${id}`, {
      method: "PATCH",
      body: patch,
    });
    setTasks((prev) => prev.map((t) => (t.id === id ? updated : t)));
    notify("Task updated");
  }

  async function handleDeleteTask(id: string) {
    const res = await fetch(`/api/tasks/${id}`, { method: "DELETE" });
    if (!res.ok) throw new Error("Could not delete task");
    setTasks((prev) => prev.filter((t) => t.id !== id));
    notify("Task deleted");
  }

  async function handleInlineDelete(id: string) {
    try {
      await handleDeleteTask(id);
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "Could not delete task.");
    }
  }

  async function updateTaskStatus(task: TaskItem, nextStatus: TaskStatus, errorMsg: string) {
    const previousStatus = task.status;
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: nextStatus } : t)));
    try {
      const updated = await apiFetch<TaskItem>(`/api/tasks/${task.id}`, {
        method: "PATCH",
        body: { status: nextStatus },
      });
      setTasks((prev) => prev.map((t) => (t.id === task.id ? updated : t)));
    } catch {
      // Targeted single-item rollback so concurrent updates to other tasks are never reverted
      setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: previousStatus } : t)));
      notify(errorMsg);
    }
  }

  function toggleDone(task: TaskItem) {
    const nextStatus: TaskStatus = task.status === "done" ? "todo" : "done";
    void updateTaskStatus(task, nextStatus, "Could not update task.");
  }

  function cycleStatus(task: TaskItem) {
    const order: TaskStatus[] = ["todo", "in_progress", "done"];
    const nextStatus = order[(order.indexOf(task.status) + 1) % order.length];
    void updateTaskStatus(task, nextStatus, "Could not update task status.");
  }

  async function handleMoveKanbanTask(taskId: string, nextStatus: TaskStatus, beforeTaskId: string | null) {
    const movingOrig = tasks.find((t) => t.id === taskId);
    if (!movingOrig) return;

    const { nextTasks, patches } = reorderKanbanColumn(tasks, taskId, nextStatus, beforeTaskId);
    if (patches.length === 0) return;

    setTasks(nextTasks);

    try {
      // Wait for every save, so a re-sync after a failure never reads tasks that are still being reordered
      const results = await Promise.allSettled(
        patches.map((p) =>
          apiFetch<TaskItem>(`/api/tasks/${p.id}`, {
            method: "PATCH",
            body: { status: p.status, order: p.order },
          }),
        ),
      );
      const saved = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
      if (saved.length < results.length) throw new Error("Some tasks were not saved");
      const savedById = new Map(saved.map((task) => [task.id, task]));
      setTasks((prev) => prev.map((t) => savedById.get(t.id) ?? t));
    } catch {
      // For a single-card patch revert that card; for multi-card rebalance re-sync authoritative state from SQLite
      if (patches.length === 1) {
        setTasks((prev) =>
          prev.map((t) =>
            t.id === taskId ? { ...t, status: movingOrig.status, order: movingOrig.order } : t,
          ),
        );
      } else {
        try {
          const fresh = await fetchAll<TaskItem>("/api/tasks");
          setTasks(fresh);
        } catch {
          // Leave current state if refresh also failed
        }
      }
      notify("Could not save new task order.");
    }
  }

  const hasActiveFilters =
    dateScope !== "all" ||
    (view === "list" && statusFilter !== "all") ||
    priorityFilter !== "all" ||
    Boolean(projectFilter) ||
    Boolean(tagFilter) ||
    Boolean(searchQuery.trim());

  function resetFilters() {
    setDateScope("all");
    setStatusFilter("all");
    setPriorityFilter("all");
    setProjectFilter("");
    setTagFilter("");
    setSearchQuery("");
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {/* Header + View Switcher */}
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Tasks</h1>
          <p className="mt-0.5 text-sm text-muted">
            Organize action items with filters or drag them across your Kanban board.
          </p>
        </div>

        <div
          role="group"
          aria-label="Task view mode"
          className="inline-flex self-start rounded-xl border border-line bg-surface p-1 text-sm font-medium"
        >
          <button
            type="button"
            onClick={() => setView("list")}
            aria-pressed={view === "list"}
            className={`inline-flex h-9 items-center gap-2 rounded-lg px-3.5 ${
              view === "list" ? "bg-indigo-500/15 text-accent-fg" : "text-muted hover:text-fg"
            }`}
          >
            <List className="size-4" aria-hidden="true" />
            <span>List</span>
          </button>
          <button
            type="button"
            onClick={() => setView("kanban")}
            aria-pressed={view === "kanban"}
            className={`inline-flex h-9 items-center gap-2 rounded-lg px-3.5 ${
              view === "kanban" ? "bg-indigo-500/15 text-accent-fg" : "text-muted hover:text-fg"
            }`}
          >
            <Columns3 className="size-4" aria-hidden="true" />
            <span>Kanban</span>
          </button>
        </div>
      </header>

      {/* Quick-Add Bar */}
      <form
        onSubmit={handleQuickAdd}
        aria-label="Quick add task"
        className="flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface p-3"
      >
        <label htmlFor={quickTitleId} className="sr-only">
          New task title
        </label>
        <input
          id={quickTitleId}
          name="title"
          type="text"
          dir="auto"
          maxLength={300}
          autoComplete="off"
          value={newTitle}
          onChange={(event) => setNewTitle(event.target.value)}
          placeholder="Add a new task..."
          className="h-10 min-w-[200px] flex-1 rounded-lg border border-line bg-bg px-3 text-sm outline-none placeholder:text-muted focus:border-accent"
        />

        <label htmlFor={quickPriorityId} className="sr-only">
          Priority
        </label>
        <select
          id={quickPriorityId}
          name="priority"
          value={newPriority}
          onChange={(event) => setNewPriority(event.target.value as TaskPriority)}
          className="h-10 rounded-lg border border-line bg-bg px-2.5 text-xs font-medium text-fg"
        >
          <option value="high">High priority</option>
          <option value="medium">Medium priority</option>
          <option value="low">Low priority</option>
        </select>

        <label htmlFor={quickDueId} className="sr-only">
          Due date
        </label>
        <input
          id={quickDueId}
          name="dueDate"
          type="date"
          value={newDueDate}
          onChange={(event) => setNewDueDate(event.target.value)}
          className="h-10 rounded-lg border border-line bg-bg px-2.5 text-xs text-fg"
        />

        <label htmlFor={quickProjectId} className="sr-only">
          Project
        </label>
        <select
          id={quickProjectId}
          name="projectId"
          value={newProjectId}
          onChange={(event) => setNewProjectId(event.target.value)}
          className="h-10 max-w-[170px] rounded-lg border border-line bg-bg px-2.5 text-xs text-fg"
        >
          <option value="">No project</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>

        <button
          type="submit"
          disabled={creating || !newTitle.trim()}
          className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
        >
          <Plus className="size-4" aria-hidden="true" />
          <span>Add task</span>
        </button>
      </form>

      {/* Filters & Search */}
      <search className="space-y-3 rounded-2xl border border-line bg-surface p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: "all", label: "All", count: counts.all },
              { id: "today", label: "Today", count: counts.today },
              { id: "upcoming", label: "Upcoming", count: counts.upcoming },
              { id: "overdue", label: "Overdue", count: counts.overdue },
            ] as const
          ).map((scope) => (
            <button
              key={scope.id}
              type="button"
              onClick={() => setDateScope(scope.id)}
              aria-pressed={dateScope === scope.id}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors ${
                dateScope === scope.id
                  ? "border-accent bg-indigo-500/15 text-accent-fg"
                  : scope.id === "overdue" && scope.count > 0
                    ? "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                    : "border-line bg-bg text-muted hover:text-fg"
              }`}
            >
              <span>{scope.label}</span>
              <span className="rounded-full bg-surface/80 px-1.5 py-0.2 text-[11px]">{scope.count}</span>
            </button>
          ))}

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="ms-auto inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-muted hover:bg-bg hover:text-fg"
            >
              <X className="size-3.5" aria-hidden="true" />
              <span>Reset filters</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-[180px] flex-1">
            <span className="sr-only">Search tasks</span>
            <Search
              className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              dir="auto"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search tasks..."
              className="h-9 w-full rounded-lg border border-line bg-bg ps-8 pe-3 text-xs outline-none placeholder:text-muted focus:border-accent"
            />
          </label>

          {view === "list" && (
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="h-9 rounded-lg border border-line bg-bg px-2.5 text-xs text-fg"
            >
              <option value="all">All statuses</option>
              <option value="todo">To Do</option>
              <option value="in_progress">Doing</option>
              <option value="done">Done</option>
            </select>
          )}

          <select
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(event) => setPriorityFilter(event.target.value)}
            className="h-9 rounded-lg border border-line bg-bg px-2.5 text-xs text-fg"
          >
            <option value="all">All priorities</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <select
            aria-label="Filter by project"
            value={projectFilter}
            onChange={(event) => setProjectFilter(event.target.value)}
            className="h-9 max-w-[160px] rounded-lg border border-line bg-bg px-2.5 text-xs text-fg"
          >
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by tag"
            value={tagFilter}
            onChange={(event) => setTagFilter(event.target.value)}
            className="h-9 max-w-[150px] rounded-lg border border-line bg-bg px-2.5 text-xs text-fg"
          >
            <option value="">All tags</option>
            {availableTagNames.map((tag) => (
              <option key={tag} value={tag}>
                #{tag}
              </option>
            ))}
          </select>
        </div>
      </search>

      {/* Main Content: List or Kanban */}
      {view === "kanban" ? (
        <KanbanBoard
          tasks={filteredTasks}
          today={today}
          projectMap={projectMap}
          onMoveTask={handleMoveKanbanTask}
          onEditTask={(task) => setEditingTaskId(task.id)}
          onQuickAdd={handleColumnQuickAdd}
        />
      ) : (
        <section className="overflow-hidden rounded-2xl border border-line bg-surface">
          {filteredTasks.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm text-muted">
                {tasks.length === 0 ? "No tasks yet. Use the bar above to add your first task." : "No tasks match your filters."}
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {filteredTasks.map((task) => {
                const done = task.status === "done";
                const overdue = !done && task.dueDate !== null && task.dueDate < today;
                const priority = PRIORITY_META[task.priority];
                const project = task.projectId ? projectMap.get(task.projectId) : undefined;

                return (
                  <li
                    key={task.id}
                    className={`flex flex-wrap items-center gap-3 px-4 py-3 transition-colors hover:bg-bg/60 ${
                      overdue ? "bg-rose-500/[0.04]" : ""
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleDone(task)}
                      aria-label={done ? `Mark "${task.title}" incomplete` : `Mark "${task.title}" complete`}
                      aria-pressed={done}
                      className="grid size-7 shrink-0 place-items-center rounded-md text-muted hover:text-accent-fg"
                    >
                      {done ? (
                        <CheckCircle2 className="size-5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                      ) : (
                        <Circle className="size-5" aria-hidden="true" />
                      )}
                    </button>

                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => setEditingTaskId(task.id)}
                        className={`block max-w-full truncate text-start text-sm font-medium hover:text-accent-fg ${
                          done ? "text-muted line-through" : "text-fg"
                        }`}
                        dir="auto"
                      >
                        {task.title}
                      </button>
                      {task.description && (
                        <p dir="auto" className="mt-0.5 truncate text-xs text-muted">
                          {task.description}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      {project && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-line bg-bg px-2 py-0.5 text-muted">
                          <span
                            className="size-2 shrink-0 rounded-full"
                            style={{ backgroundColor: project.color }}
                            aria-hidden="true"
                          />
                          <span className="max-w-[110px] truncate" dir="auto">
                            {project.title}
                          </span>
                        </span>
                      )}

                      {task.tags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => setTagFilter(tagFilter === tag ? "" : tag)}
                          className="rounded-md bg-indigo-500/10 px-1.5 py-0.5 font-medium text-accent-fg hover:bg-indigo-500/20"
                          dir="auto"
                        >
                          #{tag}
                        </button>
                      ))}

                      <span className={`rounded-md border px-2 py-0.5 font-medium ${priority.badgeClass}`}>
                        {priority.label}
                      </span>

                      <button
                        type="button"
                        onClick={() => cycleStatus(task)}
                        title="Click to cycle status"
                        className={`rounded-md border px-2 py-0.5 font-medium ${
                          task.status === "done"
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : task.status === "in_progress"
                              ? "border-indigo-500/30 bg-indigo-500/10 text-accent-fg"
                              : "border-line bg-bg text-muted"
                        }`}
                      >
                        {STATUS_LABELS[task.status]}
                      </button>

                      {task.dueDate && (
                        <span
                          className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${
                            overdue
                              ? "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                              : task.dueDate === today
                                ? "bg-indigo-500/15 text-accent-fg"
                                : "bg-bg text-muted"
                          }`}
                        >
                          {overdue ? (
                            <AlertCircle className="size-3" aria-hidden="true" />
                          ) : (
                            <Calendar className="size-3" aria-hidden="true" />
                          )}
                          <span>{formatShortDueDate(task.dueDate)}</span>
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => setEditingTaskId(task.id)}
                        aria-label={`Edit "${task.title}"`}
                        className="grid size-8 place-items-center rounded-lg text-muted hover:bg-bg hover:text-fg"
                      >
                        <Pencil className="size-3.5" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleInlineDelete(task.id)}
                        aria-label={`Delete "${task.title}"`}
                        className="grid size-8 place-items-center rounded-lg text-muted hover:bg-rose-500/10 hover:text-rose-600"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* Edit Task Modal */}
      {editingTask && (
        <TaskEditModal
          task={editingTask}
          projects={projects}
          allTags={allTags}
          onSave={handleSaveTask}
          onDelete={handleDeleteTask}
          onEnsureTag={ensureTagRegistered}
          onClose={() => setEditingTaskId(null)}
        />
      )}
    </div>
  );
}
