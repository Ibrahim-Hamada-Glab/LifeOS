"use client";

import { FilePlus, Keyboard, ListPlus, Moon, PilcrowLeft, Search, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type KeyboardEvent } from "react";
import { Modal } from "@/components/modal";
import { ApiError, apiFetch } from "@/lib/client-api";
import { MAX_SEARCH } from "@/lib/limits";
import { NAV_ITEMS } from "@/lib/nav";
import type { SearchResult } from "@/services/search";
import { useShell } from "./shell-context";

const SEARCH_DELAY_MS = 150;
const OUTAGE = "Search is not responding. Check that LifeOS is still running.";

const RESULT_SECTIONS: Record<SearchResult["type"], { label: string; href: string }> = {
  page: { label: "Note", href: "/notes" },
  task: { label: "Task", href: "/tasks" },
  project: { label: "Project", href: "/projects" },
  habit: { label: "Habit", href: "/habits" },
  journal: { label: "Journal", href: "/habits" },
};

type Item = { id: string; title: string; hint: string; icon: LucideIcon; run: () => void };

export function CommandPalette({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const { settings, saveSettings, openOverlay } = useShell();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<{ text: string; results: SearchResult[]; error?: string }>({
    text: "",
    results: [],
  });
  const [active, setActive] = useState(0);
  const text = query.trim();
  // Results belong to one query. While a new search runs, the old ones must not be selectable.
  const pending = search.text !== text;
  const results = pending ? [] : search.results;
  const error = pending ? undefined : search.error;

  useEffect(() => {
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const found = text ? await apiFetch<SearchResult[]>(`/api/search?${new URLSearchParams({ q: text })}`) : [];
        if (!stale) setSearch({ text, results: found });
      } catch (cause) {
        if (!stale) setSearch({ text, results: [], error: cause instanceof ApiError ? cause.message : OUTAGE });
      }
    }, SEARCH_DELAY_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [text]);

  const goTo = (href: string) => () => {
    router.push(href);
    onClose();
  };
  const change = (patch: Partial<typeof settings>) => () => {
    saveSettings(patch);
    onClose();
  };

  const commands: Item[] = [
    { id: "note", title: "New note", hint: "Alt N", icon: FilePlus, run: () => openOverlay("note") },
    { id: "task", title: "Quick task", hint: "Alt T", icon: ListPlus, run: () => openOverlay("task") },
    ...NAV_ITEMS.map(({ href, label, icon }) => ({
      id: href,
      title: `Go to ${label}`,
      hint: "",
      icon,
      run: goTo(href),
    })),
    {
      id: "theme",
      title: "Switch theme",
      hint: "",
      icon: Moon,
      run: change({ theme: settings.theme === "dark" ? "light" : "dark" }),
    },
    {
      id: "direction",
      title: "Switch layout direction",
      hint: "",
      icon: PilcrowLeft,
      run: change({ direction: settings.direction === "ltr" ? "rtl" : "ltr" }),
    },
    { id: "help", title: "Keyboard shortcuts", hint: "?", icon: Keyboard, run: () => openOverlay("help") },
  ];

  const items: Item[] = [
    ...commands.filter(({ title }) => title.toLowerCase().includes(text.toLowerCase())),
    ...results.map(({ type, id, title }) => ({
      id: `${type}-${id}`,
      title,
      hint: RESULT_SECTIONS[type].label,
      icon: Search,
      run: goTo(RESULT_SECTIONS[type].href),
    })),
  ];
  const activeIndex = Math.min(active, items.length - 1);

  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || items.length === 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((activeIndex + step + items.length) % items.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      items[activeIndex].run();
    }
  }

  return (
    <Modal label="Command palette" onClose={onClose}>
      <div className="flex items-center gap-3 border-b border-line px-4">
        <Search className="size-5 shrink-0 text-muted" aria-hidden="true" />
        <input
          autoFocus
          role="combobox"
          aria-label="Search or run a command"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={items.length > 0 ? `palette-${activeIndex}` : undefined}
          placeholder="Search or run a command"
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
      </div>
      <ul id="palette-list" role="listbox" aria-label="Results" className="max-h-80 overflow-y-auto p-2">
        {items.map(({ id, title, hint, icon: Icon, run }, index) => (
          <li
            key={id}
            id={`palette-${index}`}
            role="option"
            aria-selected={index === activeIndex}
            ref={index === activeIndex ? (node) => node?.scrollIntoView({ block: "nearest" }) : undefined}
            onMouseMove={() => index !== activeIndex && setActive(index)}
            onClick={run}
            className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm aria-selected:bg-indigo-500/15 aria-selected:text-accent-fg"
          >
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            <span className="truncate" dir="auto">
              {title}
            </span>
            <span className="ms-auto shrink-0 text-xs text-muted">{hint}</span>
          </li>
        ))}
      </ul>
      {items.length === 0 && !error && (
        <p className="px-5 pb-5 text-sm text-muted">{pending ? "Searching…" : `Nothing matches “${text}”.`}</p>
      )}
      {error && (
        <p role="alert" className="px-5 pb-4 text-sm text-muted">
          {error}
        </p>
      )}
    </Modal>
  );
}
