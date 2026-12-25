type Listener = () => void;

let stale = false;
let activePathname: string | null = null;
const listeners = new Set<Listener>();

export function setActivePathname(pathname: string | null) {
  activePathname = pathname;
}

/**
 * Tracks when client mutations make Next.js's Client Router Cache stale.
 * Defers router.refresh() until the next route change so in-place editing
 * never flickers, unless the user already navigated away before an async
 * save finished (e.g. an unmount autosave flush).
 */
export function markRouterCacheStale(
  originPath?: string | null,
  options?: { forceImmediate?: boolean },
) {
  if (
    options?.forceImmediate ||
    (originPath && activePathname && originPath !== activePathname)
  ) {
    stale = false;
    for (const listener of listeners) listener();
    return;
  }
  stale = true;
}

export function consumeRouterCacheStale(): boolean {
  if (!stale) return false;
  stale = false;
  return true;
}

export function onImmediateRouterRefresh(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resetRouterCacheStateForTests() {
  stale = false;
  activePathname = null;
  listeners.clear();
}
