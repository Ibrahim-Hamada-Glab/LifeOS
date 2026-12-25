"use client";

import {
  ChevronDown,
  ChevronRight,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  Pin,
  Plus,
  Search,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

export type NoteSummary = {
  id: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  tags: string[];
  projectId: string | null;
  isFavorite: boolean;
  createdAt: string;
  updatedAt: string;
};

type TreeNode = {
  page: NoteSummary;
  children: TreeNode[];
};

function buildTree(pages: readonly NoteSummary[]): TreeNode[] {
  const byId = new Map<string, TreeNode>();
  for (const page of pages) {
    byId.set(page.id, { page, children: [] });
  }
  const roots: TreeNode[] = [];
  for (const page of pages) {
    const node = byId.get(page.id)!;
    if (page.parentId && page.parentId !== page.id && byId.has(page.parentId)) {
      byId.get(page.parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

export function NotesTree({
  pages,
  selectedId,
  activeTag,
  onClearTag,
  onSelect,
  onCreatePage,
}: {
  pages: readonly NoteSummary[];
  selectedId: string | null;
  activeTag: string | null;
  onClearTag: () => void;
  onSelect: (id: string) => void;
  onCreatePage: (parentId: string | null) => void;
}) {
  const { t } = useTranslation("notes");
  const [filter, setFilter] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  const query = filter.trim().toLowerCase();

  const visiblePages = useMemo(() => {
    return pages.filter((p) => {
      if (activeTag && !p.tags.includes(activeTag)) return false;
      if (!query) return true;
      return (
        p.title.toLowerCase().includes(query) ||
        p.tags.some((tag) => tag.toLowerCase().includes(query))
      );
    });
  }, [pages, activeTag, query]);

  const tree = useMemo(() => buildTree(visiblePages), [visiblePages]);
  const favorites = useMemo(() => visiblePages.filter((p) => p.isFavorite), [visiblePages]);

  function toggleExpand(id: string) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function renderNode(node: TreeNode, depth: number) {
    const { page, children } = node;
    const hasChildren = children.length > 0;
    const isExpanded = !collapsed.has(page.id);
    const isSelected = page.id === selectedId;

    return (
      <li key={page.id} role="treeitem" aria-expanded={hasChildren ? isExpanded : undefined} aria-selected={isSelected}>
        <div
          className={`group flex items-center gap-1 rounded-lg py-1.5 pe-1.5 text-sm transition-colors ${
            isSelected
              ? "bg-indigo-500/15 font-medium text-accent-fg"
              : "text-fg hover:bg-bg"
          }`}
          style={{ paddingInlineStart: `${0.35 + depth * 0.9}rem` }}
        >
          {hasChildren ? (
            <button
              type="button"
              onClick={() => toggleExpand(page.id)}
              aria-label={isExpanded ? t("tree.collapseAria", { title: page.title }) : t("tree.expandAria", { title: page.title })}
              className="grid size-6 shrink-0 place-items-center rounded text-muted hover:bg-surface hover:text-fg"
            >
              {isExpanded ? (
                <ChevronDown className="size-3.5" aria-hidden="true" />
              ) : (
                <ChevronRight className="size-3.5 rtl:-scale-x-100" aria-hidden="true" />
              )}
            </button>
          ) : (
            <span className="size-6 shrink-0" aria-hidden="true" />
          )}

          <button
            type="button"
            onClick={() => onSelect(page.id)}
            className="flex min-w-0 flex-1 items-center gap-2 text-start"
          >
            <span className="shrink-0 text-base leading-none" aria-hidden="true">
              {page.icon ? (
                page.icon
              ) : hasChildren ? (
                isExpanded ? (
                  <FolderOpen className="size-4 text-accent-fg" />
                ) : (
                  <Folder className="size-4 text-muted" />
                )
              ) : (
                <FileText className="size-4 text-muted" />
              )}
            </span>
            <span className="truncate" dir="auto">
              {page.title}
            </span>
          </button>

          {page.isFavorite && (
            <Pin className="size-3 shrink-0 text-amber-500" aria-hidden="true" />
          )}

          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onCreatePage(page.id);
            }}
            aria-label={t("tree.addSubpageAria", { title: page.title })}
            title={t("tree.addSubpageTitle")}
            className="grid size-6 shrink-0 place-items-center rounded text-muted opacity-0 transition-opacity hover:bg-surface hover:text-accent-fg group-focus-within:opacity-100 group-hover:opacity-100"
          >
            <Plus className="size-3.5" aria-hidden="true" />
          </button>
        </div>

        {hasChildren && isExpanded && (
          <ul role="group" className="space-y-0.5">
            {children.map((child) => renderNode(child, depth + 1))}
          </ul>
        )}
      </li>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-line p-3">
        <h2 className="text-sm font-semibold">{t("tree.pagesHeading")}</h2>
        <button
          type="button"
          onClick={() => onCreatePage(null)}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-2.5 text-xs font-medium text-white hover:bg-accent-hover"
        >
          <FilePlus className="size-3.5" aria-hidden="true" />
          <span>{t("tree.newPage")}</span>
        </button>
      </div>

      <div className="space-y-2 border-b border-line p-3">
        <search>
          <label className="relative block">
            <span className="sr-only">{t("tree.filterAria")}</span>
            <Search
              className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              dir="auto"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder={t("tree.filterPlaceholder")}
              className="h-8 w-full rounded-lg border border-line bg-bg ps-8 pe-2.5 text-xs outline-none placeholder:text-muted focus:border-accent"
            />
          </label>
        </search>

        {activeTag && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1 text-xs text-accent-fg">
            <span className="truncate" dir="auto">
              {t("tree.tagFilter", { tag: activeTag })}
            </span>
            <button
              type="button"
              onClick={onClearTag}
              aria-label={t("tree.clearTagAria", { tag: activeTag })}
              className="rounded p-0.5 hover:bg-indigo-500/20"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-2">
        {favorites.length > 0 && !query && (
          <div>
            <p className="mb-1 px-2 text-[11px] font-semibold tracking-wide text-muted uppercase">
              {t("tree.pinnedHeading")}
            </p>
            <ul className="space-y-0.5">
              {favorites.map((page) => (
                <li key={`fav-${page.id}`}>
                  <button
                    type="button"
                    onClick={() => onSelect(page.id)}
                    className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-start text-sm ${
                      page.id === selectedId
                        ? "bg-indigo-500/15 font-medium text-accent-fg"
                        : "text-fg hover:bg-bg"
                    }`}
                  >
                    <span className="shrink-0 text-sm" aria-hidden="true">
                      {page.icon || <FileText className="size-3.5 text-muted" />}
                    </span>
                    <span className="truncate" dir="auto">
                      {page.title}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div>
          <p className="mb-1 px-2 text-[11px] font-semibold tracking-wide text-muted uppercase">
            {t("tree.allPagesCount", { count: visiblePages.length })}
          </p>
          {tree.length === 0 ? (
            <p className="px-2 py-4 text-xs text-muted">
              {pages.length === 0 ? t("tree.emptyNone") : t("tree.emptyFiltered")}
            </p>
          ) : (
            <ul role="tree" aria-label={t("tree.hierarchyAria")} className="space-y-0.5">
              {tree.map((node) => renderNode(node, 0))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
