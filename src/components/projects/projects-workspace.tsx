"use client";

import {
  Calendar,
  CheckCircle2,
  Circle,
  ExternalLink,
  FilePlus,
  FileText,
  FolderKanban,
  Pencil,
  Plus,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { useShell } from "@/components/shell/shell-context";
import { apiFetch } from "@/lib/client-api";
import { ProjectModal, type ProjectItem, type ProjectStatus } from "./project-modal";

export type ProjectTaskSummary = {
  id: string;
  title: string;
  status: "todo" | "in_progress" | "done";
  priority: "low" | "medium" | "high";
  dueDate: string | null;
  projectId: string | null;
};

export type ProjectNoteSummary = {
  id: string;
  title: string;
  icon: string | null;
  tags: string[];
  projectId: string | null;
  updatedAt: string;
};

const STATUS_META: Record<ProjectStatus, { label: string; className: string }> = {
  active: {
    label: "Active",
    className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  },
  on_hold: {
    label: "On Hold",
    className: "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  },
  completed: {
    label: "Completed",
    className: "border-indigo-500/30 bg-indigo-500/10 text-accent-fg",
  },
  archived: {
    label: "Archived",
    className: "border-line bg-bg text-muted",
  },
};

function formatDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(
    new Date(y, m - 1, d),
  );
}

export function ProjectsWorkspace({
  today,
  initialProjects,
  initialTasks,
  initialNotes,
  initialSelectedId,
}: {
  today: string;
  initialProjects: ProjectItem[];
  initialTasks: ProjectTaskSummary[];
  initialNotes: ProjectNoteSummary[];
  initialSelectedId: string | null;
}) {
  const router = useRouter();
  const { notify } = useShell();
  const addTaskInputId = useId();

  const [projects, setProjects] = useState<ProjectItem[]>(initialProjects);
  const [tasks, setTasks] = useState<ProjectTaskSummary[]>(initialTasks);
  const [notes, setNotes] = useState<ProjectNoteSummary[]>(initialNotes);

  const [statusFilter, setStatusFilter] = useState<"all" | ProjectStatus>("all");
  const [selectedId, setSelectedId] = useState<string | null>(
    initialSelectedId ?? initialProjects[0]?.id ?? null,
  );
  const [modalOpen, setModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<ProjectItem | null>(null);

  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [addingTask, setAddingTask] = useState(false);
  const [creatingNote, setCreatingNote] = useState(false);

  useEffect(() => setProjects(initialProjects), [initialProjects]);
  useEffect(() => setTasks(initialTasks), [initialTasks]);
  useEffect(() => setNotes(initialNotes), [initialNotes]);
  useEffect(() => {
    if (initialSelectedId) setSelectedId(initialSelectedId);
  }, [initialSelectedId]);

  const filteredProjects = useMemo(
    () => (statusFilter === "all" ? projects : projects.filter((p) => p.status === statusFilter)),
    [projects, statusFilter],
  );

  const statsByProject = useMemo(() => {
    const map = new Map<
      string,
      { tasks: ProjectTaskSummary[]; completed: number; total: number; pct: number; notes: ProjectNoteSummary[] }
    >();
    for (const p of projects) {
      map.set(p.id, { tasks: [], completed: 0, total: 0, pct: 0, notes: [] });
    }
    for (const task of tasks) {
      if (!task.projectId) continue;
      const entry = map.get(task.projectId);
      if (!entry) continue;
      entry.tasks.push(task);
      entry.total += 1;
      if (task.status === "done") entry.completed += 1;
    }
    for (const note of notes) {
      if (!note.projectId) continue;
      const entry = map.get(note.projectId);
      if (entry) entry.notes.push(note);
    }
    for (const entry of map.values()) {
      entry.pct = entry.total > 0 ? Math.round((entry.completed / entry.total) * 100) : 0;
    }
    return map;
  }, [projects, tasks, notes]);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedId) ?? filteredProjects[0] ?? null,
    [projects, filteredProjects, selectedId],
  );

  const selectedStats = selectedProject ? statsByProject.get(selectedProject.id) : undefined;

  // Keep the project on screen in the URL, so a refresh stays on it and the AI chat panel knows which one it is.
  const shownProjectId = selectedProject?.id ?? null;
  useEffect(() => {
    const url = new URL(window.location.href);
    if (shownProjectId) url.searchParams.set("id", shownProjectId);
    else url.searchParams.delete("id");
    window.history.replaceState(null, "", url.toString());
  }, [shownProjectId, initialProjects]);

  async function handleSaveProject(
    input: {
      title: string;
      description: string;
      status: ProjectStatus;
      targetDate: string | null;
      color: string;
    },
    existingId?: string,
  ) {
    if (existingId) {
      const updated = await apiFetch<ProjectItem>(`/api/projects/${existingId}`, {
        method: "PATCH",
        body: input,
      });
      setProjects((prev) => prev.map((p) => (p.id === existingId ? updated : p)));
      notify("Project updated");
    } else {
      const created = await apiFetch<ProjectItem>("/api/projects", {
        method: "POST",
        body: input,
      });
      setProjects((prev) => [created, ...prev]);
      setSelectedId(created.id);
      notify("Project created");
    }
  }

  async function handleDeleteProject(id: string) {
    await apiFetch<void>(`/api/projects/${id}`, { method: "DELETE" });
    const remaining = projects.filter((p) => p.id !== id);
    setProjects(remaining);
    setTasks((prev) => prev.map((t) => (t.projectId === id ? { ...t, projectId: null } : t)));
    setNotes((prev) => prev.map((n) => (n.projectId === id ? { ...n, projectId: null } : n)));
    if (selectedId === id) {
      setSelectedId(remaining[0]?.id ?? null);
    }
    notify("Project deleted");
  }

  async function handleQuickStatusChange(project: ProjectItem, status: ProjectStatus) {
    const previousStatus = project.status;
    setProjects((prev) => prev.map((p) => (p.id === project.id ? { ...p, status } : p)));
    try {
      const updated = await apiFetch<ProjectItem>(`/api/projects/${project.id}`, {
        method: "PATCH",
        body: { status },
      });
      setProjects((prev) => prev.map((p) => (p.id === project.id ? updated : p)));
    } catch {
      setProjects((prev) => prev.map((p) => (p.id === project.id ? { ...p, status: previousStatus } : p)));
      notify("Could not update project status.");
    }
  }

  async function toggleLinkedTask(task: ProjectTaskSummary) {
    const previousStatus = task.status;
    const nextStatus: ProjectTaskSummary["status"] = task.status === "done" ? "todo" : "done";
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: nextStatus } : t)));
    try {
      const updated = await apiFetch<ProjectTaskSummary>(`/api/tasks/${task.id}`, {
        method: "PATCH",
        body: { status: nextStatus },
      });
      setTasks((prev) => prev.map((t) => (t.id === task.id ? updated : t)));
    } catch {
      setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: previousStatus } : t)));
      notify("Could not update task.");
    }
  }

  async function handleAddTaskToProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedProject) return;
    const trimmed = newTaskTitle.trim();
    if (!trimmed || addingTask) return;
    setAddingTask(true);
    try {
      const created = await apiFetch<ProjectTaskSummary>("/api/tasks", {
        method: "POST",
        body: { title: trimmed, projectId: selectedProject.id },
      });
      setTasks((prev) => [...prev, created]);
      setNewTaskTitle("");
      notify("Task added to project");
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "Could not add task.");
    } finally {
      setAddingTask(false);
    }
  }

  async function handleCreateNoteInProject() {
    if (!selectedProject || creatingNote) return;
    setCreatingNote(true);
    try {
      const created = await apiFetch<ProjectNoteSummary>("/api/pages", {
        method: "POST",
        body: {
          title: `${selectedProject.title} — Notes`,
          icon: "📝",
          projectId: selectedProject.id,
          content: "",
        },
      });
      setNotes((prev) => [created, ...prev]);
      notify("Linked note created");
      router.push(`/notes?id=${created.id}`);
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "Could not create note.");
      setCreatingNote(false);
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      {/* Header */}
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Projects &amp; Goals</h1>
          <p className="mt-0.5 text-sm text-muted">
            Group related tasks and notes under focused goals with live progress tracking.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setEditingProject(null);
            setModalOpen(true);
          }}
          className="inline-flex h-10 items-center gap-2 self-start rounded-lg bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover"
        >
          <Plus className="size-4" aria-hidden="true" />
          <span>New project</span>
        </button>
      </header>

      {/* Status Filter Pills */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: "all", label: "All" },
            { id: "active", label: "Active" },
            { id: "on_hold", label: "On Hold" },
            { id: "completed", label: "Completed" },
            { id: "archived", label: "Archived" },
          ] as const
        ).map((item) => {
          const count =
            item.id === "all" ? projects.length : projects.filter((p) => p.status === item.id).length;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setStatusFilter(item.id)}
              aria-pressed={statusFilter === item.id}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors ${
                statusFilter === item.id
                  ? "border-accent bg-indigo-500/15 text-accent-fg"
                  : "border-line bg-surface text-muted hover:text-fg"
              }`}
            >
              <span>{item.label}</span>
              <span className="rounded-full bg-bg px-1.5 py-0.2 text-[11px]">{count}</span>
            </button>
          );
        })}
      </div>

      {projects.length === 0 ? (
        <section className="rounded-2xl border border-dashed border-line bg-surface p-12 text-center">
          <FolderKanban className="mx-auto size-10 text-muted" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-semibold">No projects yet</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted">
            Create your first project to organize milestones, linked tasks, and reference notes.
          </p>
          <button
            type="button"
            onClick={() => {
              setEditingProject(null);
              setModalOpen(true);
            }}
            className="mt-4 inline-flex h-10 items-center gap-2 rounded-lg bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover"
          >
            <Plus className="size-4" aria-hidden="true" />
            <span>Create project</span>
          </button>
        </section>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
          {/* Project Cards List */}
          <div className="space-y-3">
            {filteredProjects.length === 0 ? (
              <p className="rounded-2xl border border-line bg-surface p-6 text-center text-sm text-muted">
                No projects with this status.
              </p>
            ) : (
              filteredProjects.map((project) => {
                const stats = statsByProject.get(project.id) ?? {
                  tasks: [],
                  completed: 0,
                  total: 0,
                  pct: 0,
                  notes: [],
                };
                const isSelected = selectedProject?.id === project.id;
                const statusInfo = STATUS_META[project.status];
                const pastDue =
                  project.targetDate !== null &&
                  project.targetDate < today &&
                  project.status === "active" &&
                  stats.pct < 100;

                return (
                  <button
                    key={project.id}
                    type="button"
                    onClick={() => setSelectedId(project.id)}
                    aria-pressed={isSelected}
                    className={`w-full rounded-2xl border p-4 text-start transition-colors ${
                      isSelected
                        ? "border-accent bg-indigo-500/[0.06] ring-1 ring-accent/40"
                        : "border-line bg-surface hover:border-accent/60"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className="size-3 shrink-0 rounded-full"
                          style={{ backgroundColor: project.color }}
                          aria-hidden="true"
                        />
                        <h2 className="truncate text-sm font-semibold text-fg" dir="auto">
                          {project.title}
                        </h2>
                      </div>
                      <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusInfo.className}`}>
                        {statusInfo.label}
                      </span>
                    </div>

                    {project.description && (
                      <p dir="auto" className="mt-1.5 line-clamp-2 text-xs text-muted">
                        {project.description}
                      </p>
                    )}

                    {/* Progress Bar */}
                    <div className="mt-3">
                      <div className="mb-1 flex items-center justify-between text-[11px] text-muted">
                        <span>
                          {stats.completed}/{stats.total} tasks · {stats.notes.length} notes
                        </span>
                        <span className="font-semibold text-fg">{stats.pct}%</span>
                      </div>
                      <div
                        role="progressbar"
                        aria-label={`${project.title} progress`}
                        aria-valuenow={stats.pct}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        className="h-2 w-full overflow-hidden rounded-full bg-line"
                      >
                        <div
                          className="h-full rounded-full transition-[width] duration-300"
                          style={{ width: `${stats.pct}%`, backgroundColor: project.color }}
                        />
                      </div>
                    </div>

                    {project.targetDate && (
                      <p
                        className={`mt-2.5 flex items-center gap-1.5 text-[11px] ${
                          pastDue ? "font-medium text-rose-600 dark:text-rose-400" : "text-muted"
                        }`}
                      >
                        <Calendar className="size-3" aria-hidden="true" />
                        <span>Target: {formatDate(project.targetDate)}</span>
                      </p>
                    )}
                  </button>
                );
              })
            )}
          </div>

          {/* Selected Project Detail Workspace */}
          {selectedProject && selectedStats ? (
            <section className="space-y-5 rounded-2xl border border-line bg-surface p-5 sm:p-6">
              {/* Project Header */}
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="size-4 shrink-0 rounded-full"
                      style={{ backgroundColor: selectedProject.color }}
                      aria-hidden="true"
                    />
                    <h2 className="text-xl font-semibold tracking-tight" dir="auto">
                      {selectedProject.title}
                    </h2>
                  </div>
                  {selectedProject.description && (
                    <p dir="auto" className="mt-2 whitespace-pre-wrap text-sm text-muted">
                      {selectedProject.description}
                    </p>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-muted">
                    {selectedProject.targetDate && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-bg px-2.5 py-1">
                        <Calendar className="size-3.5" aria-hidden="true" />
                        <span>Target {formatDate(selectedProject.targetDate)}</span>
                      </span>
                    )}
                    <label className="inline-flex items-center gap-1.5">
                      <span>Status:</span>
                      <select
                        value={selectedProject.status}
                        onChange={(event) =>
                          void handleQuickStatusChange(selectedProject, event.target.value as ProjectStatus)
                        }
                        className="h-7 rounded-md border border-line bg-bg px-2 text-xs font-medium text-fg"
                      >
                        <option value="active">Active</option>
                        <option value="on_hold">On Hold</option>
                        <option value="completed">Completed</option>
                        <option value="archived">Archived</option>
                      </select>
                    </label>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setEditingProject(selectedProject);
                    setModalOpen(true);
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-bg px-3 text-xs font-medium hover:border-accent"
                >
                  <Pencil className="size-3.5" aria-hidden="true" />
                  <span>Edit project</span>
                </button>
              </div>

              {/* Overall Progress Summary */}
              <div className="rounded-xl bg-bg p-4">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-medium text-muted">Overall task completion</span>
                  <span className="font-semibold text-fg">
                    {selectedStats.completed} of {selectedStats.total} tasks ({selectedStats.pct}%)
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label={`${selectedProject.title} task completion`}
                  aria-valuenow={selectedStats.pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="h-2.5 w-full overflow-hidden rounded-full bg-line"
                >
                  <div
                    className="h-full rounded-full transition-[width] duration-300"
                    style={{ width: `${selectedStats.pct}%`, backgroundColor: selectedProject.color }}
                  />
                </div>
              </div>

              {/* Linked Tasks */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">Linked Tasks ({selectedStats.total})</h3>
                  <Link
                    href={`/tasks?project=${selectedProject.id}`}
                    className="inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-accent-fg"
                  >
                    <span>Open in Tasks</span>
                    <ExternalLink className="size-3" aria-hidden="true" />
                  </Link>
                </div>

                {selectedStats.tasks.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-line bg-bg/40 px-4 py-5 text-center text-xs text-muted">
                    No tasks linked to this project yet. Add one below.
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {selectedStats.tasks.map((task) => {
                      const done = task.status === "done";
                      return (
                        <li
                          key={task.id}
                          className="flex items-center gap-2.5 rounded-xl border border-line bg-bg/50 px-3 py-2.5 text-sm"
                        >
                          <button
                            type="button"
                            onClick={() => void toggleLinkedTask(task)}
                            aria-label={done ? `Mark "${task.title}" incomplete` : `Mark "${task.title}" complete`}
                            aria-pressed={done}
                            className="shrink-0 text-muted hover:text-accent-fg"
                          >
                            {done ? (
                              <CheckCircle2 className="size-4 text-emerald-500" aria-hidden="true" />
                            ) : (
                              <Circle className="size-4" aria-hidden="true" />
                            )}
                          </button>
                          <Link
                            href={`/tasks?id=${task.id}`}
                            dir="auto"
                            className={`min-w-0 flex-1 truncate font-medium hover:text-accent-fg ${
                              done ? "text-muted line-through" : "text-fg"
                            }`}
                          >
                            {task.title}
                          </Link>
                          {task.dueDate && (
                            <span className="shrink-0 text-xs text-muted">{task.dueDate}</span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}

                <form onSubmit={handleAddTaskToProject} className="flex gap-2">
                  <label htmlFor={addTaskInputId} className="sr-only">
                    Add task to {selectedProject.title}
                  </label>
                  <input
                    id={addTaskInputId}
                    type="text"
                    dir="auto"
                    maxLength={300}
                    value={newTaskTitle}
                    onChange={(event) => setNewTaskTitle(event.target.value)}
                    placeholder={`Add a task to ${selectedProject.title}...`}
                    className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-bg px-3 text-sm outline-none placeholder:text-muted focus:border-accent"
                  />
                  <button
                    type="submit"
                    disabled={addingTask || !newTaskTitle.trim()}
                    className="inline-flex h-9 items-center gap-1 rounded-lg bg-accent px-3 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50"
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    <span>Add</span>
                  </button>
                </form>
              </div>

              {/* Linked Notes */}
              <div className="space-y-3 border-t border-line pt-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">Linked Notes ({selectedStats.notes.length})</h3>
                  <button
                    type="button"
                    disabled={creatingNote}
                    onClick={() => void handleCreateNoteInProject()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 text-xs font-medium hover:border-accent hover:text-accent-fg disabled:opacity-50"
                  >
                    <FilePlus className="size-3.5" aria-hidden="true" />
                    <span>New linked note</span>
                  </button>
                </div>

                {selectedStats.notes.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-line bg-bg/40 px-4 py-5 text-center text-xs text-muted">
                    No notes linked yet. Create one above or link an existing note in the Notes editor.
                  </p>
                ) : (
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {selectedStats.notes.map((note) => (
                      <li key={note.id}>
                        <Link
                          href={`/notes?id=${note.id}`}
                          className="flex items-center gap-2.5 rounded-xl border border-line bg-bg/50 p-3 text-sm transition-colors hover:border-accent"
                        >
                          <span className="shrink-0 text-base" aria-hidden="true">
                            {note.icon || <FileText className="size-4 text-muted" />}
                          </span>
                          <span className="truncate font-medium text-fg" dir="auto">
                            {note.title}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          ) : null}
        </div>
      )}

      {modalOpen && (
        <ProjectModal
          project={editingProject}
          onSave={handleSaveProject}
          onDelete={editingProject ? handleDeleteProject : undefined}
          onClose={() => {
            setModalOpen(false);
            setEditingProject(null);
          }}
        />
      )}
    </div>
  );
}
