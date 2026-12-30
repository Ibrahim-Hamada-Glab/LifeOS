"use client";

import {
  AlertCircle,
  Calendar,
  Columns3,
  List,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { TaskCheck } from "@/components/check-mark";
import { useTranslation } from "react-i18next";
import { registerTag } from "@/components/dashboard/ui-utils";
import { useFocusTimer } from "@/components/focus/focus-context";
import { AdoSyncStatus, type AdoSyncInfo } from "@/components/integrations/ado-sync-status";
import { PullRequestsSection } from "@/components/integrations/pull-requests-section";
import { useShell } from "@/components/shell/shell-context";
import { errorText } from "@/i18n/error-text";
import { useFormat } from "@/i18n/use-format";
import { activeStateFilter, compareAdoStates, sprintNameOf } from "@/lib/ado-states";
import { apiFetch, fetchAll } from "@/lib/client-api";
import type { PullRequestView } from "@/services/integrations/pull-requests";
import { AdoStatePicker, type AdoStatePatchResponse } from "./ado-state-picker";
import { KanbanBoard } from "./kanban-board";
import { reorderKanbanColumn } from "./kanban-order";
import {
  ExternalLinkBadge,
  FocusTaskButton,
  FocusTimeBadge,
  RecurrenceBadge,
  useTaskLinks,
  useUpdateTaskLink,
} from "./task-badges";
import { TaskEditModal } from "./task-modal";
import {
  PRIORITY_META,
  RECURRENCE_RULES,
  STATUS_LABEL_KEYS,
  type TaskItem,
  type TaskPatchResponse,
  type TaskPriority,
  type TaskProjectOption,
  type TaskRecurrenceRule,
  type TaskStatus,
  type TaskTagOption,
} from "./types";

type DateScope = "all" | "today" | "upcoming" | "overdue";
type ViewMode = "list" | "kanban";

export function TasksWorkspace({
  today,
  initialNowMs,
  initialTasks,
  initialProjects,
  initialTags,
  initialEditId,
  initialTagFilter,
  initialProjectFilter,
  initialView,
  pullRequests,
  adoSync,
  adoWriteBackEnabled,
}: {
  today: string;
  initialNowMs: number;
  initialTasks: TaskItem[];
  initialProjects: TaskProjectOption[];
  initialTags: TaskTagOption[];
  initialEditId: string | null;
  initialTagFilter: string;
  initialProjectFilter: string;
  initialView: ViewMode;
  pullRequests: PullRequestView[] | null;
  adoSync: AdoSyncInfo | null;
  adoWriteBackEnabled: boolean | null;
}) {
  const { t } = useTranslation(["tasks", "common"]);
  const router = useRouter();
  const tRef = useRef(t);
  tRef.current = t;
  const fmt = useFormat();
  const { notify } = useShell();
  const { lastCompletedFocus, detachTask } = useFocusTimer();
  const quickTitleId = useId();
  const quickDueId = useId();
  const quickPriorityId = useId();
  const quickProjectId = useId();
  const quickRepeatId = useId();

  const [tasks, setTasks] = useState<TaskItem[]>(initialTasks);
  const [projects, setProjects] = useState<TaskProjectOption[]>(initialProjects);
  const [allTags, setAllTags] = useState<TaskTagOption[]>(initialTags);

  const [view, setView] = useState<ViewMode>(initialView);
  const [dateScope, setDateScope] = useState<DateScope>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [chosenAdoState, setChosenAdoState] = useState<string>("");
  const [groupByAdoState, setGroupByAdoState] = useState<boolean>(false);
  const [priorityFilter, setPriorityFilter] = useState<string>("all");
  const [projectFilter, setProjectFilter] = useState<string>(initialProjectFilter);
  const [tagFilter, setTagFilter] = useState<string>(initialTagFilter);
  const [searchQuery, setSearchQuery] = useState("");
  const taskLinks = useTaskLinks();
  const updateTaskLink = useUpdateTaskLink();

  // Quick-add bar state
  const [newTitle, setNewTitle] = useState("");
  const [newPriority, setNewPriority] = useState<TaskPriority>("medium");
  const [newDueDate, setNewDueDate] = useState("");
  const [newProjectId, setNewProjectId] = useState(initialProjectFilter);
  const [newRecurrenceRule, setNewRecurrenceRule] = useState<TaskRecurrenceRule>("none");
  const [creating, setCreating] = useState(false);

  // Edit modal state
  const [editingTaskId, setEditingTaskId] = useState<string | null>(initialEditId);
  const seenFocusSeqRef = useRef(lastCompletedFocus?.seq ?? 0);

  useEffect(() => setTasks(initialTasks), [initialTasks]);
  useEffect(() => setProjects(initialProjects), [initialProjects]);
  useEffect(() => setAllTags(initialTags), [initialTags]);
  useEffect(() => {
    if (!lastCompletedFocus || lastCompletedFocus.seq <= seenFocusSeqRef.current) return;
    seenFocusSeqRef.current = lastCompletedFocus.seq;
    if (!lastCompletedFocus.taskId) return;
    setTasks((prev) =>
      prev.map((task) =>
        task.id === lastCompletedFocus.taskId
          ? {
              ...task,
              totalFocusMinutes:
                lastCompletedFocus.taskTotalFocusMinutes ?? task.totalFocusMinutes + lastCompletedFocus.addedMinutes,
            }
          : task,
      ),
    );
  }, [lastCompletedFocus]);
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
    const set = new Set<string>(allTags.map((tag) => tag.name));
    for (const task of tasks) {
      for (const tag of task.tags) set.add(tag);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [allTags, tasks]);

  const adoStates = useMemo(() => {
    const byKey = new Map<string, { state: string; category?: string; color?: string }>();
    for (const task of tasks) {
      const link = taskLinks[task.id];
      if (link?.provider !== "azure_devops" || !link.state) continue;
      const key = link.state.toLowerCase();
      if (!byKey.has(key)) {
        byKey.set(key, {
          state: link.state,
          category: link.metadata?.stateCategory,
          color: link.metadata?.stateColor,
        });
      }
    }
    return [...byKey.values()].sort(compareAdoStates);
  }, [tasks, taskLinks]);
  const hasAdoTasks = adoStates.length > 0;
  const adoStateFilter = activeStateFilter(chosenAdoState, adoStates);

  const counts = useMemo(() => {
    let todayCount = 0;
    let upcomingCount = 0;
    let overdueCount = 0;
    for (const task of tasks) {
      if (!task.dueDate) continue;
      if (task.dueDate === today) todayCount += 1;
      else if (task.dueDate > today && task.status !== "done") upcomingCount += 1;
      else if (task.dueDate < today && task.status !== "done") overdueCount += 1;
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
      // Only apply status and ADO state filters in List view so hidden filters never hide Kanban columns
      if (view === "list" && statusFilter !== "all" && task.status !== statusFilter) return false;
      if (view === "list" && adoStateFilter) {
        const link = taskLinks[task.id];
        if (link?.provider !== "azure_devops" || link.state.toLowerCase() !== adoStateFilter.toLowerCase()) {
          return false;
        }
      }
      if (priorityFilter !== "all" && task.priority !== priorityFilter) return false;
      if (projectFilter && task.projectId !== projectFilter) return false;
      if (tagFilter && !task.tags.includes(tagFilter)) return false;
      if (
        q &&
        !task.title.toLowerCase().includes(q) &&
        !task.description.toLowerCase().includes(q) &&
        !task.tags.some((tag) => tag.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [tasks, dateScope, today, view, statusFilter, adoStateFilter, taskLinks, priorityFilter, projectFilter, tagFilter, searchQuery]);

  const groupedListTasks = useMemo(() => {
    if (view !== "list" || !hasAdoTasks || !groupByAdoState) return null;
    const byKey = new Map<string, { state: string; category?: string; color?: string; items: TaskItem[] }>();
    const other: TaskItem[] = [];
    for (const task of filteredTasks) {
      const link = taskLinks[task.id];
      if (link?.provider === "azure_devops" && link.state) {
        const key = link.state.toLowerCase();
        const existing = byKey.get(key);
        if (existing) {
          existing.items.push(task);
        } else {
          byKey.set(key, {
            state: link.state,
            category: link.metadata?.stateCategory,
            color: link.metadata?.stateColor,
            items: [task],
          });
        }
      } else {
        other.push(task);
      }
    }
    const ordered = [...byKey.values()].sort(compareAdoStates);
    return { groups: ordered, other };
  }, [view, hasAdoTasks, groupByAdoState, filteredTasks, taskLinks]);

  const editingTask = useMemo(
    () => (editingTaskId ? tasks.find((task) => task.id === editingTaskId) ?? null : null),
    [tasks, editingTaskId],
  );

  const ensureTagRegistered = useCallback(
    async (name: string) => {
      if (allTags.some((tag) => tag.name.toLowerCase() === name.toLowerCase())) return;
      try {
        const created = await registerTag(name);
        if (created) {
          setAllTags((prev) => [...prev, created].sort((a, b) => a.name.localeCompare(b.name)));
        }
      } catch (cause) {
        notify(errorText(tRef.current, cause, tRef.current("notices.tagRegisterError")));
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
          recurrenceRule: newRecurrenceRule,
          tags: tagFilter ? [tagFilter] : [],
        },
      });
      setTasks((prev) => [...prev, created]);
      setNewTitle("");
      setNewRecurrenceRule("none");
      notify(t("notices.added"));
    } catch (cause) {
      notify(errorText(t, cause, t("notices.addError")));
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
      notify(t("notices.added"));
      return true;
    } catch (cause) {
      notify(errorText(t, cause, t("notices.addError")));
      return false;
    }
  }

  function applyPatchedTask(response: TaskPatchResponse): TaskItem {
    const { nextOccurrence, ...saved } = response;
    if (nextOccurrence) {
      setTasks((prev) => {
        const updatedList = prev.map((task) => (task.id === saved.id ? saved : task));
        return updatedList.some((task) => task.id === nextOccurrence.id)
          ? updatedList
          : [...updatedList, nextOccurrence];
      });
      if (nextOccurrence.dueDate) {
        notify(t("notices.recurringCompleted", { date: fmt.shortDate(nextOccurrence.dueDate) }));
      }
    } else {
      setTasks((prev) => prev.map((task) => (task.id === saved.id ? saved : task)));
    }
    return saved;
  }

  async function handleSaveTask(id: string, patch: Partial<TaskItem>) {
    const response = await apiFetch<TaskPatchResponse>(`/api/tasks/${id}`, {
      method: "PATCH",
      body: patch,
    });
    applyPatchedTask(response);
    if (!response.nextOccurrence) notify(t("notices.updated"));
  }

  function handleAdoStateUpdated(result: AdoStatePatchResponse) {
    applyPatchedTask({
      ...result.task,
      ...(result.nextOccurrence ? { nextOccurrence: result.nextOccurrence } : {}),
    });
    updateTaskLink(result.task.id, result.link);
    if (!result.nextOccurrence) {
      notify(t("adoState.updated", { number: result.link.number, state: result.link.state }));
    }
    router.refresh();
  }

  async function handleDeleteTask(id: string) {
    await apiFetch<void>(`/api/tasks/${id}`, { method: "DELETE" });
    detachTask(id);
    setTasks((prev) => prev.filter((task) => task.id !== id));
    notify(t("notices.deleted"));
  }

  async function handleInlineDelete(id: string) {
    try {
      await handleDeleteTask(id);
    } catch (cause) {
      notify(errorText(t, cause, t("notices.deleteError")));
    }
  }

  async function updateTaskStatus(task: TaskItem, nextStatus: TaskStatus, errorMsg: string) {
    const previousStatus = task.status;
    setTasks((prev) => prev.map((item) => (item.id === task.id ? { ...item, status: nextStatus } : item)));
    try {
      const response = await apiFetch<TaskPatchResponse>(`/api/tasks/${task.id}`, {
        method: "PATCH",
        body: { status: nextStatus },
      });
      applyPatchedTask(response);
    } catch {
      // Targeted single-item rollback so concurrent updates to other tasks are never reverted
      setTasks((prev) => prev.map((item) => (item.id === task.id ? { ...item, status: previousStatus } : item)));
      notify(errorMsg);
    }
  }

  function toggleDone(task: TaskItem) {
    const nextStatus: TaskStatus = task.status === "done" ? "todo" : "done";
    void updateTaskStatus(task, nextStatus, t("notices.updateError"));
  }

  function cycleStatus(task: TaskItem) {
    const order: TaskStatus[] = ["todo", "in_progress", "done"];
    const nextStatus = order[(order.indexOf(task.status) + 1) % order.length];
    void updateTaskStatus(task, nextStatus, t("notices.statusError"));
  }

  async function handleMoveKanbanTask(taskId: string, nextStatus: TaskStatus, beforeTaskId: string | null) {
    const movingOrig = tasks.find((task) => task.id === taskId);
    if (!movingOrig) return;

    const { nextTasks, patches } = reorderKanbanColumn(tasks, taskId, nextStatus, beforeTaskId);
    if (patches.length === 0) return;

    setTasks(nextTasks);

    try {
      // Wait for every save, so a re-sync after a failure never reads tasks that are still being reordered
      const results = await Promise.allSettled(
        patches.map((p) =>
          apiFetch<TaskPatchResponse>(`/api/tasks/${p.id}`, {
            method: "PATCH",
            body: { status: p.status, order: p.order },
          }),
        ),
      );
      const saved = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
      if (saved.length < results.length) throw new Error("Some tasks were not saved");
      const savedById = new Map<string, TaskItem>();
      const spawned: TaskItem[] = [];
      for (const entry of saved) {
        const { nextOccurrence, ...cleanTask } = entry;
        savedById.set(cleanTask.id, cleanTask);
        if (nextOccurrence) spawned.push(nextOccurrence);
      }
      setTasks((prev) => {
        const mapped = prev.map((task) => savedById.get(task.id) ?? task);
        const existingIds = new Set(mapped.map((task) => task.id));
        const additions = spawned.filter((task) => !existingIds.has(task.id));
        return additions.length > 0 ? [...mapped, ...additions] : mapped;
      });
      const firstSpawned = spawned[0];
      if (firstSpawned?.dueDate) {
        notify(t("notices.recurringCompleted", { date: fmt.shortDate(firstSpawned.dueDate) }));
      }
    } catch {
      // For a single-card patch revert that card; for multi-card rebalance re-sync authoritative state from SQLite
      if (patches.length === 1) {
        setTasks((prev) =>
          prev.map((task) =>
            task.id === taskId ? { ...task, status: movingOrig.status, order: movingOrig.order } : task,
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
      notify(t("notices.reorderError"));
    }
  }

  const hasActiveFilters =
    dateScope !== "all" ||
    (view === "list" && statusFilter !== "all") ||
    (view === "list" && Boolean(adoStateFilter)) ||
    priorityFilter !== "all" ||
    Boolean(projectFilter) ||
    Boolean(tagFilter) ||
    Boolean(searchQuery.trim());

  function resetFilters() {
    setDateScope("all");
    setStatusFilter("all");
    setChosenAdoState("");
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
          <h1 className="text-3xl leading-tight font-bold sm:text-4xl sm:leading-tight rtl:leading-normal">{t("title")}</h1>
          <p className="mt-0.5 text-sm text-muted">{t("subtitle")}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3 self-start">
          <AdoSyncStatus adoSync={adoSync} initialNowMs={initialNowMs} />
          <div
            role="group"
            aria-label={t("viewModeAria")}
            className="inline-flex rounded-xl border border-line bg-surface p-1 text-sm font-medium"
          >
            <button
              type="button"
              onClick={() => setView("list")}
              aria-pressed={view === "list"}
              className={`inline-flex h-9 items-center gap-2 rounded-lg px-3.5 ${
                view === "list" ? "bg-accent/15 text-accent-fg" : "text-muted hover:text-fg"
              }`}
            >
              <List className="size-4" aria-hidden="true" />
              <span>{t("views.list")}</span>
            </button>
            <button
              type="button"
              onClick={() => setView("kanban")}
              aria-pressed={view === "kanban"}
              className={`inline-flex h-9 items-center gap-2 rounded-lg px-3.5 ${
                view === "kanban" ? "bg-accent/15 text-accent-fg" : "text-muted hover:text-fg"
              }`}
            >
              <Columns3 className="size-4" aria-hidden="true" />
              <span>{t("views.kanban")}</span>
            </button>
          </div>
        </div>
      </header>

      <PullRequestsSection pullRequests={pullRequests} variant="tasks" />

      {/* Quick-Add Bar */}
      <form
        onSubmit={handleQuickAdd}
        aria-label={t("quickAdd.formAria")}
        className="flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface p-3"
      >
        <label htmlFor={quickTitleId} className="sr-only">
          {t("quickAdd.titleLabel")}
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
          placeholder={t("quickAdd.titlePlaceholder")}
          className="h-10 min-w-[200px] flex-1 rounded-lg border border-line bg-bg px-3 text-sm outline-none placeholder:text-muted focus:border-accent"
        />

        <label htmlFor={quickPriorityId} className="sr-only">
          {t("common:labels.priority")}
        </label>
        <select
          id={quickPriorityId}
          name="priority"
          value={newPriority}
          onChange={(event) => setNewPriority(event.target.value as TaskPriority)}
          className="h-10 rounded-lg border border-line bg-bg px-2.5 text-xs font-medium text-fg"
        >
          <option value="high">{t("quickAdd.highPriority")}</option>
          <option value="medium">{t("quickAdd.mediumPriority")}</option>
          <option value="low">{t("quickAdd.lowPriority")}</option>
        </select>

        <label htmlFor={quickDueId} className="sr-only">
          {t("common:labels.dueDate")}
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
          {t("quickAdd.projectLabel")}
        </label>
        <select
          id={quickProjectId}
          name="projectId"
          value={newProjectId}
          onChange={(event) => setNewProjectId(event.target.value)}
          className="h-10 max-w-[170px] rounded-lg border border-line bg-bg px-2.5 text-xs text-fg"
        >
          <option value="">{t("quickAdd.noProject")}</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>

        <label htmlFor={quickRepeatId} className="sr-only">
          {t("quickAdd.repeatLabel")}
        </label>
        <select
          id={quickRepeatId}
          name="recurrenceRule"
          value={newRecurrenceRule}
          onChange={(event) => setNewRecurrenceRule(event.target.value as TaskRecurrenceRule)}
          className="h-10 rounded-lg border border-line bg-bg px-2.5 text-xs text-fg"
        >
          {RECURRENCE_RULES.map((rule) => (
            <option key={rule} value={rule}>
              {t(`recurrence.${rule}`)}
            </option>
          ))}
        </select>

        <button
          type="submit"
          disabled={creating || !newTitle.trim()}
          className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover disabled:opacity-50"
        >
          <Plus className="size-4" aria-hidden="true" />
          <span>{t("quickAdd.submit")}</span>
        </button>
      </form>

      {/* Filters & Search */}
      <search className="space-y-3 rounded-2xl border border-line bg-surface p-3.5">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: "all", label: t("scopes.all"), count: counts.all },
              { id: "today", label: t("scopes.today"), count: counts.today },
              { id: "upcoming", label: t("scopes.upcoming"), count: counts.upcoming },
              { id: "overdue", label: t("scopes.overdue"), count: counts.overdue },
            ] as const
          ).map((scope) => (
            <button
              key={scope.id}
              type="button"
              onClick={() => setDateScope(scope.id)}
              aria-pressed={dateScope === scope.id}
              className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors ${
                dateScope === scope.id
                  ? "border-accent bg-accent/15 text-accent-fg"
                  : scope.id === "overdue" && scope.count > 0
                    ? "border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-300"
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
              <span>{t("filters.reset")}</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-[180px] flex-1">
            <span className="sr-only">{t("filters.searchLabel")}</span>
            <Search
              className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              dir="auto"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={t("filters.searchPlaceholder")}
              className="h-9 w-full rounded-lg border border-line bg-bg ps-8 pe-3 text-xs outline-none placeholder:text-muted focus:border-accent"
            />
          </label>

          {view === "list" && (
            <select
              aria-label={t("filters.byStatus")}
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="h-9 rounded-lg border border-line bg-bg px-2.5 text-xs text-fg"
            >
              <option value="all">{t("filters.allStatuses")}</option>
              <option value="todo">{t("common:status.todo")}</option>
              <option value="in_progress">{t("common:status.in_progress")}</option>
              <option value="done">{t("common:status.done")}</option>
            </select>
          )}

          {view === "list" && hasAdoTasks && (
            <>
              <select
                aria-label={t("filters.byAdoState")}
                value={adoStateFilter}
                onChange={(event) => setChosenAdoState(event.target.value)}
                className="h-9 max-w-[170px] rounded-lg border border-line bg-bg px-2.5 text-xs text-fg"
              >
                <option value="">{t("filters.allAdoStates")}</option>
                {adoStates.map((item) => (
                  <option key={item.state} value={item.state}>
                    {item.state}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setGroupByAdoState((current) => !current)}
                aria-pressed={groupByAdoState}
                className={`h-9 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                  groupByAdoState
                    ? "border-accent bg-accent/15 text-accent-fg"
                    : "border-line bg-bg text-muted hover:text-fg"
                }`}
              >
                {t("filters.groupByAdoState")}
              </button>
            </>
          )}

          <select
            aria-label={t("filters.byPriority")}
            value={priorityFilter}
            onChange={(event) => setPriorityFilter(event.target.value)}
            className="h-9 rounded-lg border border-line bg-bg px-2.5 text-xs text-fg"
          >
            <option value="all">{t("filters.allPriorities")}</option>
            <option value="high">{t("common:priority.high")}</option>
            <option value="medium">{t("common:priority.medium")}</option>
            <option value="low">{t("common:priority.low")}</option>
          </select>

          <select
            aria-label={t("filters.byProject")}
            value={projectFilter}
            onChange={(event) => setProjectFilter(event.target.value)}
            className="h-9 max-w-[160px] rounded-lg border border-line bg-bg px-2.5 text-xs text-fg"
          >
            <option value="">{t("filters.allProjects")}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>

          <select
            aria-label={t("filters.byTag")}
            value={tagFilter}
            onChange={(event) => setTagFilter(event.target.value)}
            className="h-9 max-w-[150px] rounded-lg border border-line bg-bg px-2.5 text-xs text-fg"
          >
            <option value="">{t("filters.allTags")}</option>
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
        // Not clipped, so the state menu can open past the edge. The first and last rows round their own corners.
        <section className="rounded-2xl border border-line bg-surface">
          {filteredTasks.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm text-muted">
                {tasks.length === 0 ? t("list.emptyNone") : t("list.emptyFiltered")}
              </p>
            </div>
          ) : (() => {
            const renderTaskRow = (task: TaskItem) => {
              const done = task.status === "done";
              const overdue = !done && task.dueDate !== null && task.dueDate < today;
              const priority = PRIORITY_META[task.priority];
              const project = task.projectId ? projectMap.get(task.projectId) : undefined;
              const link = taskLinks[task.id];
              const adoMeta = link?.provider === "azure_devops" ? link.metadata : undefined;
              const sprintName = sprintNameOf(adoMeta?.iterationPath);
              const adoTags = adoMeta?.tags;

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
                    aria-label={
                      done
                        ? t("list.markIncomplete", { title: task.title })
                        : t("list.markComplete", { title: task.title })
                    }
                    aria-pressed={done}
                    className="grid size-7 shrink-0 place-items-center rounded-md text-muted hover:text-accent-fg"
                  >
                    <TaskCheck done={done} className="size-5" />
                  </button>

                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => setEditingTaskId(task.id)}
                      data-done={done || undefined}
                      className={`strike block max-w-full truncate text-start text-sm font-medium hover:text-accent-fg ${
                        done ? "text-muted" : "text-fg"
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
                    {adoMeta && (adoMeta.workItemType || sprintName || (adoTags && adoTags.length > 0)) && (
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                        {adoMeta.workItemType && (
                          <span dir="auto" className="rounded border border-line/70 bg-bg px-1.5 py-0.5 font-medium">
                            {adoMeta.workItemType}
                          </span>
                        )}
                        {sprintName && (
                          <span dir="auto" className="rounded border border-line/70 bg-bg px-1.5 py-0.5">
                            {sprintName}
                          </span>
                        )}
                        {adoTags?.map((adoTag) => (
                          <span key={adoTag} dir="auto" className="rounded bg-bg px-1.5 py-0.5">
                            {adoTag}
                          </span>
                        ))}
                      </div>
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
                        className="rounded-md bg-accent/10 px-1.5 py-0.5 font-medium text-accent-fg hover:bg-accent/20"
                        dir="auto"
                      >
                        #{tag}
                      </button>
                    ))}

                    <RecurrenceBadge rule={task.recurrenceRule} interval={task.recurrenceInterval} />
                    <FocusTimeBadge minutes={task.totalFocusMinutes} />
                    {adoWriteBackEnabled && link?.provider === "azure_devops" ? (
                      <span className="inline-flex items-center gap-1">
                        <ExternalLinkBadge taskId={task.id} hideState />
                        <AdoStatePicker taskId={task.id} link={link} onUpdated={handleAdoStateUpdated} />
                      </span>
                    ) : (
                      <ExternalLinkBadge taskId={task.id} />
                    )}

                    <span className={`rounded-md border px-2 py-0.5 font-medium ${priority.badgeClass}`}>
                      {t(`common:${priority.labelKey}`)}
                    </span>

                    <button
                      type="button"
                      onClick={() => cycleStatus(task)}
                      title={t("list.cycleStatusTitle")}
                      className={`rounded-md border px-2 py-0.5 font-medium ${
                        task.status === "done"
                          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          : task.status === "in_progress"
                            ? "border-accent/30 bg-accent/10 text-accent-fg"
                            : "border-line bg-bg text-muted"
                      }`}
                    >
                      {t(`common:${STATUS_LABEL_KEYS[task.status]}`)}
                    </button>

                    {task.dueDate && (
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium ${
                          overdue
                            ? "bg-rose-500/15 text-rose-800 dark:text-rose-300"
                            : task.dueDate === today
                              ? "bg-accent/15 text-accent-fg"
                              : "bg-bg text-muted"
                        }`}
                      >
                        {overdue ? (
                          <AlertCircle className="size-3" aria-hidden="true" />
                        ) : (
                          <Calendar className="size-3" aria-hidden="true" />
                        )}
                        <span>{fmt.shortDate(task.dueDate)}</span>
                      </span>
                    )}

                    <FocusTaskButton task={task} />

                    <button
                      type="button"
                      onClick={() => setEditingTaskId(task.id)}
                      aria-label={t("list.editAria", { title: task.title })}
                      className="grid size-8 place-items-center rounded-lg text-muted hover:bg-bg hover:text-fg"
                    >
                      <Pencil className="size-3.5" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleInlineDelete(task.id)}
                      aria-label={t("list.deleteAria", { title: task.title })}
                      className="grid size-8 place-items-center rounded-lg text-muted hover:bg-rose-500/10 hover:text-rose-600"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              );
            };

            if (!groupedListTasks) {
              return (
                <ul className="divide-y divide-line [&>li:first-child]:rounded-t-2xl [&>li:last-child]:rounded-b-2xl">
                  {filteredTasks.map(renderTaskRow)}
                </ul>
              );
            }

            return (
              <div className="divide-y divide-line [&>div:first-child>div]:rounded-t-2xl [&>div:last-child>ul>li:last-child]:rounded-b-2xl">
                {groupedListTasks.groups.map((group) => (
                  <div key={group.state}>
                    <div className="flex items-center gap-2 bg-bg/70 px-4 py-2 text-xs font-semibold text-fg">
                      {group.color && (
                        <span
                          className="size-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: group.color }}
                          aria-hidden="true"
                        />
                      )}
                      <span dir="auto">{group.state}</span>
                      <span className="rounded-full bg-surface px-1.5 py-0.5 text-[11px] font-medium text-muted">
                        {group.items.length}
                      </span>
                    </div>
                    <ul className="divide-y divide-line">{group.items.map(renderTaskRow)}</ul>
                  </div>
                ))}
                {groupedListTasks.other.length > 0 && (
                  <div>
                    <div className="flex items-center gap-2 bg-bg/70 px-4 py-2 text-xs font-semibold text-muted">
                      <span>{t("list.otherTasks")}</span>
                      <span className="rounded-full bg-surface px-1.5 py-0.5 text-[11px] font-medium text-muted">
                        {groupedListTasks.other.length}
                      </span>
                    </div>
                    <ul className="divide-y divide-line">{groupedListTasks.other.map(renderTaskRow)}</ul>
                  </div>
                )}
              </div>
            );
          })()}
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
