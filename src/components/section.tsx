import type { ReactNode } from "react";
import { DEFAULT_LIST_LIMIT } from "@/lib/limits";

export function PageHeader({ title, description }: { title: string; description: string }) {
  return (
    <header className="mb-6">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {/* bdi keeps punctuation in place when the text and layout directions differ. */}
      <p className="mt-1 text-sm text-muted">
        <bdi>{description}</bdi>
      </p>
    </header>
  );
}

export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-line bg-surface p-4">
      {title && <h2 className="mb-2 px-1 text-sm font-semibold">{title}</h2>}
      {children}
    </section>
  );
}

type ListItem = { id: string; title: string; icon?: string | null; color?: string; detail?: string | null };

/** Read-only list of saved items, used until each section gets its full view. */
export function ItemList({ items, empty }: { items: ListItem[]; empty: string }) {
  if (items.length === 0) {
    return (
      <p className="px-1 py-2 text-sm text-muted">
        <bdi>{empty}</bdi>
      </p>
    );
  }
  return (
    <>
      <ul className="divide-y divide-line">
        {items.map(({ id, title, icon, color, detail }) => (
          <li key={id} className="flex items-center gap-3 px-1 py-2.5 text-sm">
            {icon && <span aria-hidden="true">{icon}</span>}
            {color && !icon && (
              <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
            )}
            <span className="truncate" dir="auto">
              {title}
            </span>
            {detail && <span className="ms-auto shrink-0 text-xs text-muted">{detail}</span>}
          </li>
        ))}
      </ul>
      {items.length >= DEFAULT_LIST_LIMIT && (
        <p className="px-1 pt-3 text-xs text-muted">
          <bdi>Showing the first {DEFAULT_LIST_LIMIT}. Use search to find the rest.</bdi>
        </p>
      )}
    </>
  );
}
