"use client";

import type { AreaIcon } from "@/components/area-icons";
import {
  BookOpen,
  CircleCheckBig,
  FilePlus,
  FileText,
  FolderKanban,
  Inbox,
  Keyboard,
  Languages,
  ListPlus,
  Moon,
  Repeat,
  Search,
  Sparkles,
  Tag as TagIcon,
  type LucideIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Modal } from "@/components/modal";
import { useShell } from "@/components/shell/shell-context";
import { errorText } from "@/i18n/error-text";
import { LANGUAGE_NAMES } from "@/i18n/languages";
import { APP_NAME } from "@/lib/brand";
import { apiFetch, fetchAll } from "@/lib/client-api";
import { todayLocal } from "@/lib/date";
import { MAX_SEARCH } from "@/lib/limits";
import { navItemsFor } from "@/lib/nav";
import type { SearchResult } from "@/services/search";

const SEARCH_DELAY_MS = 120;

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
  icon: LucideIcon | AreaIcon;
  dotColor?: string;
  run: () => void;
};

const RESULT_META = {
  page: {
    sectionKey: "nav.notes",
    labelKey: "palette.resultType.page",
    icon: FileText,
    href: (r: SearchResult) => `/notes?id=${encodeURIComponent(r.id)}`,
  },
  task: {
    sectionKey: "nav.tasks",
    labelKey: "palette.resultType.task",
    icon: CircleCheckBig,
    href: (r: SearchResult) => `/tasks?id=${encodeURIComponent(r.id)}`,
  },
  project: {
    sectionKey: "nav.projects",
    labelKey: "palette.resultType.project",
    icon: FolderKanban,
    href: (r: SearchResult) => `/projects?id=${encodeURIComponent(r.id)}`,
  },
  habit: {
    sectionKey: "nav.habits",
    labelKey: "palette.resultType.habit",
    icon: Repeat,
    href: () => "/habits",
  },
  journal: {
    sectionKey: "nav.habits",
    labelKey: "palette.resultType.journal",
    icon: BookOpen,
    href: (r: SearchResult) => `/habits?tab=journal&date=${encodeURIComponent(r.title)}`,
  },
} as const;

export function CommandPalette({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(["shell", "common"]);
  const tRef = useRef(t);
  tRef.current = t;
  const router = useRouter();
  const { isGuest, settings, saveSettings, openOverlay, toggleChat } = useShell();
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
        setSearchError(errorText(tRef.current, cause, tRef.current("palette.searchUnavailable", { app: APP_NAME })));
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
        section: t("palette.sections.quickActions"),
        title: t("shortcuts.note"),
        hint: "Alt N",
        icon: FilePlus,
        run: () => openOverlay("note"),
      },
      {
        id: "cmd-task",
        section: t("palette.sections.quickActions"),
        title: t("shortcuts.task"),
        hint: "Alt T",
        icon: ListPlus,
        run: () => openOverlay("task"),
      },
      {
        id: "cmd-inbox",
        section: t("palette.sections.quickActions"),
        title: t("shortcuts.inbox"),
        hint: "Alt I",
        icon: Inbox,
        run: () => openOverlay("inbox"),
      },
      {
        id: "cmd-journal",
        section: t("palette.sections.quickActions"),
        title: t("palette.openJournal"),
        hint: t("palette.resultType.journal"),
        icon: BookOpen,
        run: goTo(`/habits?tab=journal&date=${todayLocal()}`),
      },
      {
        id: "cmd-ai",
        section: t("palette.sections.quickActions"),
        title: t("palette.askAi"),
        hint: t("palette.hints.chat"),
        icon: Sparkles,
        run: () => {
          toggleChat();
          onClose();
        },
      },
      ...navItemsFor(isGuest).map(({ href, labelKey, icon }) => ({
        id: `nav-${href}`,
        section: t("palette.sections.navigation"),
        title: t("palette.goTo", { page: t(labelKey) }),
        hint: t("palette.hints.page"),
        icon,
        run: goTo(href),
      })),
      {
        id: "cmd-theme",
        section: t("palette.sections.preferences"),
        title: settings.theme === "dark" ? t("palette.switchToLightTheme") : t("palette.switchToDarkTheme"),
        hint: t("palette.hints.theme"),
        icon: Moon,
        run: change({ theme: settings.theme === "dark" ? "light" : "dark" }),
      },
      {
        id: "cmd-language",
        section: t("palette.sections.preferences"),
        title: t("switchLanguage", { language: LANGUAGE_NAMES[settings.language === "en" ? "ar" : "en"] }),
        hint: t("palette.hints.language"),
        icon: Languages,
        run: change({ language: settings.language === "en" ? "ar" : "en" }),
      },
      {
        id: "cmd-help",
        section: t("palette.sections.preferences"),
        title: t("keyboardShortcuts"),
        hint: "?",
        icon: Keyboard,
        run: () => openOverlay("help"),
      },
    ];

    const matchedTags: PaletteItem[] = tags
      .filter((tag) => (!normalizedQuery ? true : tag.name.toLowerCase().includes(normalizedQuery)))
      .slice(0, text ? 8 : 5)
      .flatMap((tag): PaletteItem[] => {
        const entries: PaletteItem[] = [
          {
            id: `tag-tasks-${tag.id}`,
            section: t("common:labels.tags"),
            title: `#${tag.name}`,
            subtitle: t("palette.filterTasksTag"),
            hint: t("palette.hints.tasksTag"),
            icon: TagIcon,
            dotColor: tag.color,
            run: goTo(`/tasks?tag=${encodeURIComponent(tag.name)}`),
          },
        ];
        if (text) {
          entries.push({
            id: `tag-notes-${tag.id}`,
            section: t("common:labels.tags"),
            title: `#${tag.name}`,
            subtitle: t("palette.filterNotesTag"),
            hint: t("palette.hints.notesTag"),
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
        section: t(meta.sectionKey),
        title: result.title,
        subtitle: result.snippet?.trim() || undefined,
        hint: t(meta.labelKey),
        icon: meta.icon,
        run: goTo(meta.href(result)),
      };
    });

    if (!text) {
      return [...quickActions.slice(0, 5), ...matchedTags, ...quickActions.slice(5)];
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
    isGuest,
    results,
    tags,
    settings,
    router,
    onClose,
    saveSettings,
    openOverlay,
    toggleChat,
    t,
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
    <Modal label={t("palette.label")} onClose={onClose}>
      <div className="flex items-center gap-3 border-b border-line px-4">
        <Search className="size-5 shrink-0 text-muted" aria-hidden="true" />
        <input
          autoFocus
          role="combobox"
          aria-label={t("palette.searchAria")}
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={items.length > 0 ? `palette-${activeIndex}` : undefined}
          placeholder={t("palette.searchPlaceholder")}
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

      <ul id="palette-list" role="listbox" aria-label={t("palette.resultsAria")} className="max-h-96 overflow-y-auto p-2">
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
                  selected ? "bg-accent/15 text-accent-fg" : "text-fg hover:bg-bg"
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
            t("palette.searching")
          ) : (
            <Trans i18nKey="palette.noMatches" ns="shell" values={{ query: text }} components={{ query: <bdi /> }} />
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
