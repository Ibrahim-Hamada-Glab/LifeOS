import { RouteLoadingAnnouncer } from "@/components/shell/route-loading";

export default function Loading() {
  return (
    <>
      <RouteLoadingAnnouncer />
      <div className="skeleton mx-auto max-w-6xl space-y-6" aria-busy="true" inert aria-hidden="true">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-2">
            <h1 className="max-w-xs text-2xl font-semibold tracking-tight">Loading workspace</h1>
            <p className="skeleton-line max-w-md text-sm">Loading your workspace items.</p>
          </div>
          <button
            type="button"
            className="rounded-lg border border-line px-3.5 py-2 text-sm font-medium"
          >
            New item
          </button>
        </header>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((card) => (
            <section key={card} className="space-y-3 rounded-xl border border-line bg-surface p-4">
              <h2 className="text-sm font-semibold">Section title</h2>
              <p className="text-sm leading-relaxed">
                Placeholder summary text that reserves space while the page loads.
              </p>
            </section>
          ))}
        </div>

        <section className="space-y-4 rounded-xl border border-line bg-surface p-4">
          <h2 className="text-sm font-semibold">Recent items</h2>
          <ul className="space-y-3 ps-5 text-sm">
            <li>First loading item placeholder</li>
            <li>Second loading item placeholder</li>
            <li>Third loading item placeholder</li>
            <li>Fourth loading item placeholder</li>
          </ul>
        </section>
      </div>
    </>
  );
}
