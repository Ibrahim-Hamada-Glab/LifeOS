"use client";

import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { AlertCircle, Calendar, GripVertical, Pencil, Plus } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useFormat } from "@/i18n/use-format";
import { ExternalLinkBadge, FocusTaskButton, FocusTimeBadge, RecurrenceBadge } from "./task-badges";
import {
  KANBAN_COLUMNS,
  PRIORITY_META,
  STATUS_LABEL_KEYS,
  type TaskItem,
  type TaskProjectOption,
  type TaskStatus,
} from "./types";

function KanbanCardContent({
  task,
  today,
  project,
  onEdit,
  dragHandleProps,
  isOverlay = false,
}: {
  task: TaskItem;
  today: string;
  project?: TaskProjectOption;
  onEdit?: (task: TaskItem) => void;
  dragHandleProps?: Record<string, unknown>;
  isOverlay?: boolean;
}) {
  const { t } = useTranslation(["tasks", "common"]);
  const fmt = useFormat();
  const priority = PRIORITY_META[task.priority];
  const overdue = task.status !== "done" && task.dueDate !== null && task.dueDate < today;

  return (
    <div
      className={`rounded-xl border bg-surface p-3 transition-shadow ${
        isOverlay
          ? "border-accent shadow-2xl ring-2 ring-accent/30"
          : overdue
            ? "border-rose-500/35 hover:border-rose-500/60"
            : "border-line hover:border-accent/60"
      }`}
    >
      <div className="flex items-start gap-2">
        <button
          type="button"
          aria-label={t("kanban.dragAria", { title: task.title })}
          {...dragHandleProps}
          className="mt-0.5 grid size-6 shrink-0 cursor-grab place-items-center rounded text-muted hover:bg-bg hover:text-fg active:cursor-grabbing"
        >
          <GripVertical className="size-3.5" aria-hidden="true" />
        </button>

        <div className="min-w-0 flex-1">
          <p
            dir="auto"
            className={`text-sm font-medium leading-snug ${
              task.status === "done" ? "text-muted line-through" : "text-fg"
            }`}
          >
            {task.title}
          </p>
          {task.description && (
            <p dir="auto" className="mt-1 line-clamp-2 text-xs text-muted">
              {task.description}
            </p>
          )}
        </div>

        {onEdit && (
          <div className="flex shrink-0 items-center gap-0.5">
            <FocusTaskButton task={task} size="sm" />
            <button
              type="button"
              onClick={() => onEdit(task)}
              aria-label={t("kanban.editAria", { title: task.title })}
              className="grid size-7 shrink-0 place-items-center rounded-lg text-muted hover:bg-bg hover:text-accent-fg"
            >
              <Pencil className="size-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className={`rounded-md border px-1.5 py-0.5 font-medium ${priority.badgeClass}`}>
          {t(`common:${priority.labelKey}`)}
        </span>

        <RecurrenceBadge rule={task.recurrenceRule} interval={task.recurrenceInterval} compact />
        <FocusTimeBadge minutes={task.totalFocusMinutes} compact />
        <ExternalLinkBadge taskId={task.id} compact />

        {task.dueDate && (
          <span
            className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium ${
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

        {project && (
          <span className="inline-flex items-center gap-1 rounded-md bg-bg px-1.5 py-0.5 text-muted">
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: project.color }}
              aria-hidden="true"
            />
            <span className="max-w-[100px] truncate" dir="auto">
              {project.title}
            </span>
          </span>
        )}

        {task.tags.slice(0, 3).map((tag) => (
          <span
            key={tag}
            dir="auto"
            className="rounded-md bg-accent/10 px-1.5 py-0.5 font-medium text-accent-fg"
          >
            #{tag}
          </span>
        ))}
      </div>
    </div>
  );
}

function SortableKanbanCard({
  task,
  today,
  project,
  onEdit,
}: {
  task: TaskItem;
  today: string;
  project?: TaskProjectOption;
  onEdit: (task: TaskItem) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    data: { type: "task", status: task.status },
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.35 : 1,
  };

  return (
    <div ref={setNodeRef} style={style}>
      <KanbanCardContent
        task={task}
        today={today}
        project={project}
        onEdit={onEdit}
        dragHandleProps={{ ...attributes, ...listeners }}
      />
    </div>
  );
}

function KanbanColumn({
  status,
  label,
  dotClass,
  tasks,
  today,
  projectMap,
  onEdit,
  onQuickAdd,
}: {
  status: TaskStatus;
  label: string;
  dotClass: string;
  tasks: TaskItem[];
  today: string;
  projectMap: Map<string, TaskProjectOption>;
  onEdit: (task: TaskItem) => void;
  onQuickAdd: (status: TaskStatus, title: string) => Promise<boolean>;
}) {
  const { t } = useTranslation(["tasks", "common"]);
  const { setNodeRef, isOver } = useDroppable({
    id: `column:${status}`,
    data: { type: "column", status },
  });

  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);

  async function submitInline(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const ok = await onQuickAdd(status, trimmed);
      if (ok) {
        setDraft("");
        setAdding(false);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      ref={setNodeRef}
      aria-label={t("kanban.columnAria", { label })}
      className={`flex min-h-[24rem] min-w-0 flex-col rounded-2xl border p-3 transition-colors ${
        isOver ? "border-accent bg-accent/[0.06]" : "border-line bg-bg/60"
      }`}
    >
      <div className="mb-3 flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2">
          <span className={`size-2.5 rounded-full ${dotClass}`} aria-hidden="true" />
          <h2 className="text-sm font-semibold">{label}</h2>
        </div>
        <span className="rounded-full bg-surface px-2 py-0.5 text-xs font-medium text-muted">{tasks.length}</span>
      </div>

      <SortableContext items={tasks.map((task) => task.id)} strategy={verticalListSortingStrategy}>
        <div className="flex flex-1 flex-col gap-2.5">
          {tasks.map((task) => (
            <SortableKanbanCard
              key={task.id}
              task={task}
              today={today}
              project={task.projectId ? projectMap.get(task.projectId) : undefined}
              onEdit={onEdit}
            />
          ))}
          {tasks.length === 0 && (
            <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-line/80 p-6 text-center text-xs text-muted">
              {t("kanban.dropHere")}
            </div>
          )}
        </div>
      </SortableContext>

      <div className="mt-3 pt-1">
        {adding ? (
          <form onSubmit={submitInline} className="space-y-2 rounded-xl border border-line bg-surface p-2.5">
            <input
              type="text"
              autoFocus
              dir="auto"
              maxLength={300}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={t("kanban.addPlaceholder", { label })}
              aria-label={t("kanban.addAria", { label })}
              className="h-9 w-full rounded-lg border border-line bg-bg px-2.5 text-xs outline-none focus:border-accent"
            />
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setAdding(false);
                  setDraft("");
                }}
                className="h-8 rounded-lg border border-line px-2.5 text-xs text-muted hover:text-fg"
              >
                {t("common:actions.cancel")}
              </button>
              <button
                type="submit"
                disabled={busy || !draft.trim()}
                className="h-8 rounded-lg bg-accent px-3 text-xs font-medium text-on-accent hover:bg-accent-hover disabled:opacity-50"
              >
                {t("common:actions.add")}
              </button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-line text-xs font-medium text-muted hover:border-accent hover:bg-surface hover:text-accent-fg"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span>{t("kanban.addTask")}</span>
          </button>
        )}
      </div>
    </section>
  );
}

export function KanbanBoard({
  tasks,
  today,
  projectMap,
  onMoveTask,
  onEditTask,
  onQuickAdd,
}: {
  tasks: TaskItem[];
  today: string;
  projectMap: Map<string, TaskProjectOption>;
  onMoveTask: (taskId: string, nextStatus: TaskStatus, beforeTaskId: string | null) => Promise<void>;
  onEditTask: (task: TaskItem) => void;
  onQuickAdd: (status: TaskStatus, title: string) => Promise<boolean>;
}) {
  const { t } = useTranslation(["tasks", "common"]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overStatus, setOverStatus] = useState<TaskStatus | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const columns = useMemo(() => {
    const grouped: Record<TaskStatus, TaskItem[]> = { todo: [], in_progress: [], done: [] };
    const sorted = [...tasks].sort((a, b) => a.order - b.order);
    for (const task of sorted) {
      grouped[task.status].push(task);
    }
    return grouped;
  }, [tasks]);

  const activeTask = useMemo(() => tasks.find((task) => task.id === activeId) ?? null, [tasks, activeId]);

  function resolveColumn(id: string): TaskStatus | null {
    if (id.startsWith("column:")) {
      return id.slice("column:".length) as TaskStatus;
    }
    const found = tasks.find((task) => task.id === id);
    return found ? found.status : null;
  }

  const announcements = useMemo<Announcements>(() => {
    const taskTitle = (id: string | number) => tasks.find((item) => item.id === String(id))?.title ?? String(id);
    const columnName = (status: TaskStatus) => t(`common:${STATUS_LABEL_KEYS[status]}`);
    return {
      onDragStart({ active }) {
        return t("kanban.dnd.pickedUp", { title: taskTitle(active.id) });
      },
      onDragOver({ active, over }) {
        if (!over) return;
        const overKey = String(over.id);
        const col = resolveColumn(overKey);
        if (!col) return;
        if (overKey.startsWith("column:")) {
          return t("kanban.dnd.movedOverColumn", { title: taskTitle(active.id), column: columnName(col) });
        }
        return t("kanban.dnd.movedOverTask", {
          title: taskTitle(active.id),
          target: taskTitle(over.id),
          column: columnName(col),
        });
      },
      onDragEnd({ active, over }) {
        const title = taskTitle(active.id);
        if (!over) return t("kanban.dnd.dropped", { title });
        const col = resolveColumn(String(over.id));
        return col
          ? t("kanban.dnd.droppedInColumn", { title, column: columnName(col) })
          : t("kanban.dnd.dropped", { title });
      },
      onDragCancel({ active }) {
        return t("kanban.dnd.cancelled", { title: taskTitle(active.id) });
      },
    };
  }, [tasks, t]);

  function handleDragStart(event: DragStartEvent) {
    setActiveId(String(event.active.id));
  }

  function handleDragOver(event: DragOverEvent) {
    const overId = event.over ? String(event.over.id) : null;
    setOverStatus(overId ? resolveColumn(overId) : null);
  }

  function handleDragEnd(event: DragEndEvent) {
    const draggedId = String(event.active.id);
    const overId = event.over ? String(event.over.id) : null;
    setActiveId(null);
    setOverStatus(null);

    if (!overId || draggedId === overId) return;

    const targetStatus = resolveColumn(overId) ?? overStatus;
    if (!targetStatus) return;

    const visibleDest = columns[targetStatus];
    const dragged = tasks.find((task) => task.id === draggedId);
    const destWithoutDragged = visibleDest.filter((task) => task.id !== draggedId);

    // Resolve the anchor task ID immediately after the drop slot so filtered drops place accurately in full column
    let beforeTaskId: string | null = null;
    if (!overId.startsWith("column:")) {
      const idxInFiltered = destWithoutDragged.findIndex((task) => task.id === overId);
      if (idxInFiltered >= 0) {
        let insertSlot = idxInFiltered;
        if (dragged && dragged.status === targetStatus) {
          const oldIdx = visibleDest.findIndex((task) => task.id === draggedId);
          const overOrigIdx = visibleDest.findIndex((task) => task.id === overId);
          if (oldIdx < overOrigIdx) insertSlot = idxInFiltered + 1;
        }
        beforeTaskId = destWithoutDragged[insertSlot]?.id ?? null;
      }
    }

    void onMoveTask(draggedId, targetStatus, beforeTaskId);
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      accessibility={{
        announcements,
        screenReaderInstructions: { draggable: t("kanban.dnd.instructions") },
      }}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {KANBAN_COLUMNS.map((col) => (
          <KanbanColumn
            key={col.id}
            status={col.id}
            label={t(`common:${col.labelKey}`)}
            dotClass={col.dotClass}
            tasks={columns[col.id]}
            today={today}
            projectMap={projectMap}
            onEdit={onEditTask}
            onQuickAdd={onQuickAdd}
          />
        ))}
      </div>

      <DragOverlay>
        {activeTask ? (
          <KanbanCardContent
            task={activeTask}
            today={today}
            project={activeTask.projectId ? projectMap.get(activeTask.projectId) : undefined}
            isOverlay
          />
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
