"use client";

import {
  BookOpen,
  CircleCheckBig,
  FilePlus,
  FileText,
  FolderKanban,
  Keyboard,
  ListPlus,
  Moon,
  PilcrowLeft,
  Repeat,
  Search,
  Sparkles,
  Tag as TagIcon,
  type LucideIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { Modal } from "@/components/modal";
import { useShell } from "@/components/shell/shell-context";
import { ApiError, apiFetch, fetchAll } from "@/lib/client-api";
import { todayLocal } from "@/lib/date";
import { MAX_SEARCH } from "@/lib/limits";
import { NAV_ITEMS } from "@/lib/nav";
import type { SearchResult } from "@/services/search";

const SEARCH_DELAY_MS = 120;
const OUTAGE = "Search is not responding. Check that LifeOS is still running.";

type TagRecord = {
  id: string;
  name: string;
  color: string;
};

type PaletteItem = {
  id: string;
  section: string;
  title: string;
  subtitle?: string;
  hint: string;
  icon: LucideIcon;
  dotColor?: string;
  run: () => void;
};

const RESULT_META: Record<
  SearchResult["type"],
  { section: string; label: string; icon: LucideIcon; href: (r: SearchResult) => string }
> = {
  page: {
    section: "Notes",
    label: "Note",
    icon: FileText,
    href: (r) => `/notes?id=${encodeURIComponent(r.id)}`,
  },
  task: {
    section: "Tasks",
    label: "Task",
    icon: CircleCheckBig,
    href: (r) => `/tasks?id=${encodeURIComponent(r.id)}`,
  },
  project: {
    section: "Projects",
    label: "Project",
    icon: FolderKanban,
    href: (r) => `/projects?id=${encodeURIComponent(r.id)}`,
  },
  habit: {
    section: "Habits & Journal",
    label: "Habit",
    icon: Repeat,
    href: () => "/habits",
  },
  journal: {
    section: "Habits & Journal",
    label: "Journal",
    icon: BookOpen,
    href: (r) => `/habits?tab=journal&date=${encodeURIComponent(r.title)}`,
  },
};

export function CommandPalette({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const { settings, saveSettings, openOverlay, toggleChat } = useShell();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [resultsQuery, setResultsQuery] = useState("");
  const [tags, setTags] = useState<TagRecord[]>([]);
  const [searchError, setSearchError] = useState<string>();
  const [active, setActive] = useState(0);

  const text = query.trim();
  const searchTerm = text.replace(/^#/, "");
  const normalizedQuery = searchTerm.toLowerCase();
  const isTagPrefix = text.startsWith("#");
  // Results and errors belong to one query. While a new search runs, the old ones must not show.
  const pending = resultsQuery !== searchTerm;
  const error = pending ? undefined : searchError;

  // Load tags once when Command Palette mounts
  useEffect(() => {
    let cancelled = false;
    fetchAll<TagRecord>("/api/tags")
      .then((list) => {
        if (!cancelled) setTags(list);
      })
      .catch(() => {
        // Non-fatal: search still works without tags
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Debounced global full-text search across notes, tasks, projects, habits, journal
  useEffect(() => {
    let stale = false;
    if (!searchTerm) {
      setResults([]);
      setResultsQuery("");
      setSearchError(undefined);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        const found = await apiFetch<SearchResult[]>(
          `/api/search?${new URLSearchParams({ q: searchTerm })}`,
        );
        if (stale) return;
        setResults(found);
        setResultsQuery(searchTerm);
        setSearchError(undefined);
      } catch (cause) {
        if (stale) return;
        setResults([]);
        setResultsQuery(searchTerm);
        setSearchError(cause instanceof ApiError ? cause.message : OUTAGE);
      }
    }, SEARCH_DELAY_MS);

    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [searchTerm]);

  const items = useMemo<PaletteItem[]>(() => {
    const goTo = (href: string) => () => {
      router.push(href);
      onClose();
    };
    const change = (patch: Partial<typeof settings>) => () => {
      saveSettings(patch);
      onClose();
    };

    const quickActions: PaletteItem[] = [
      {
        id: "cmd-note",
        section: "Quick Actions",
        title: "New note",
        hint: "Alt N",
        icon: FilePlus,
        run: () => openOverlay("note"),
      },
      {
        id: "cmd-task",
        section: "Quick Actions",
        title: "Quick task",
        hint: "Alt T",
        icon: ListPlus,
        run: () => openOverlay("task"),
      },
      {
        id: "cmd-journal",
        section: "Quick Actions",
        title: "Open Today's Journal",
        hint: "Journal",
        icon: BookOpen,
        run: goTo(`/habits?tab=journal&date=${todayLocal()}`),
      },
      {
        id: "cmd-ai",
        section: "Quick Actions",
        title: "Ask AI Assistant",
        hint: "Chat",
        icon: Sparkles,
        run: () => {
          toggleChat();
          onClose();
        },
      },
      ...NAV_ITEMS.map(({ href, label, icon }) => ({
        id: `nav-${href}`,
        section: "Navigation",
        title: `Go to ${label}`,
        hint: "Page",
        icon,
        run: goTo(href),
      })),
      {
        id: "cmd-theme",
        section: "Preferences",
        title: `Switch to ${settings.theme === "dark" ? "light" : "dark"} theme`,
        hint: "Theme",
        icon: Moon,
        run: change({ theme: settings.theme === "dark" ? "light" : "dark" }),
      },
      {
        id: "cmd-direction",
        section: "Preferences",
        title: `Switch to ${settings.direction === "ltr" ? "RTL" : "LTR"} layout`,
        hint: "Layout",
        icon: PilcrowLeft,
        run: change({ direction: settings.direction === "ltr" ? "rtl" : "ltr" }),
      },
      {
        id: "cmd-help",
        section: "Preferences",
        title: "Keyboard shortcuts",
        hint: "?",
        icon: Keyboard,
        run: () => openOverlay("help"),
      },
    ];

    const matchedTags: PaletteItem[] = tags
      .filter((t) => (!normalizedQuery ? true : t.name.toLowerCase().includes(normalizedQuery)))
      .slice(0, text ? 8 : 5)
      .flatMap((tag): PaletteItem[] => {
        const entries: PaletteItem[] = [
          {
            id: `tag-tasks-${tag.id}`,
            section: "Tags",
            title: `#${tag.name}`,
            subtitle: "Filter tasks with this tag",
            hint: "Tasks Tag",
            icon: TagIcon,
            dotColor: tag.color,
            run: goTo(`/tasks?tag=${encodeURIComponent(tag.name)}`),
          },
        ];
        if (text) {
          entries.push({
            id: `tag-notes-${tag.id}`,
            section: "Tags",
            title: `#${tag.name}`,
            subtitle: "Filter notes with this tag",
            hint: "Notes Tag",
            icon: TagIcon,
            dotColor: tag.color,
            run: goTo(`/notes?tag=${encodeURIComponent(tag.name)}`),
          });
        }
        return entries;
      });

    // Only surface search results once they match the current query so Enter never runs stale results
    const freshResults = pending ? [] : results;
    const matchedResults: PaletteItem[] = freshResults.map((result) => {
      const meta = RESULT_META[result.type];
      return {
        id: `${result.type}-${result.id}`,
        section: meta.section,
        title: result.title,
        subtitle: result.snippet?.trim() || undefined,
        hint: meta.label,
        icon: meta.icon,
        run: goTo(meta.href(result)),
      };
    });

    if (!text) {
      return [...quickActions.slice(0, 4), ...matchedTags, ...quickActions.slice(4)];
    }

    const matchedActions = isTagPrefix
      ? []
      : quickActions.filter((cmd) => cmd.title.toLowerCase().includes(normalizedQuery));

    if (isTagPrefix) {
      return [...matchedTags, ...matchedResults];
    }

    return [...matchedResults, ...matchedTags, ...matchedActions];
  }, [
    text,
    pending,
    normalizedQuery,
    isTagPrefix,
    results,
    tags,
    settings,
    router,
    onClose,
    saveSettings,
    openOverlay,
    toggleChat,
  ]);

  const activeIndex = items.length > 0 ? Math.min(active, items.length - 1) : 0;

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || items.length === 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((activeIndex + step + items.length) % items.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      items[activeIndex]?.run();
    }
  }

  return (
    <Modal label="Command palette" onClose={onClose}>
      <div className="flex items-center gap-3 border-b border-line px-4">
        <Search className="size-5 shrink-0 text-muted" aria-hidden="true" />
        <input
          autoFocus
          role="combobox"
          aria-label="Search notes, tasks, projects, tags, or run a command"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={items.length > 0 ? `palette-${activeIndex}` : undefined}
          placeholder="Search notes, tasks, projects, #tags, or commands..."
          dir="auto"
          maxLength={MAX_SEARCH}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          className="h-12 w-full bg-transparent text-sm outline-none placeholder:text-muted"
        />
        <kbd className="hidden shrink-0 rounded border border-line px-1.5 py-0.5 font-sans text-[10px] text-muted sm:inline">
          ESC
        </kbd>
      </div>

      <ul id="palette-list" role="listbox" aria-label="Search results and commands" className="max-h-96 overflow-y-auto p-2">
        {items.map((item, index) => {
          const prevSection = index > 0 ? items[index - 1].section : null;
          const showHeading = item.section !== prevSection;
          const Icon = item.icon;
          const selected = index === activeIndex;

          return (
            <li key={item.id} role="presentation">
              {showHeading && (
                <div className="px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-muted uppercase">
                  {item.section}
                </div>
              )}
              <div
                id={`palette-${index}`}
                role="option"
                aria-selected={selected}
                ref={selected ? (node) => node?.scrollIntoView({ block: "nearest" }) : undefined}
                onMouseMove={() => index !== activeIndex && setActive(index)}
                onClick={item.run}
                className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm ${
                  selected ? "bg-indigo-500/15 text-accent-fg" : "text-fg hover:bg-bg"
                }`}
              >
                {item.dotColor ? (
                  <span
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: item.dotColor }}
                    aria-hidden="true"
                  />
                ) : (
                  <Icon className="size-4 shrink-0" aria-hidden="true" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium" dir="auto">
                    {item.title}
                  </div>
                  {item.subtitle && (
                    <div className="truncate text-xs text-muted" dir="auto">
                      {item.subtitle}
                    </div>
                  )}
                </div>
                <span className="ms-auto shrink-0 rounded bg-bg px-1.5 py-0.5 text-[11px] text-muted">
                  {item.hint}
                </span>
              </div>
            </li>
          );
        })}
      </ul>

      {items.length === 0 && !error && (
        <p className="px-5 py-6 text-center text-sm text-muted">
          {pending ? (
            "Searching..."
          ) : (
            <>
              Nothing matches &ldquo;<bdi>{text}</bdi>&rdquo;.
            </>
          )}
        </p>
      )}
      {error && (
        <p role="alert" className="px-5 pb-4 text-sm text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
    </Modal>
  );
}
