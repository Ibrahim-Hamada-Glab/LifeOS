export type InboxItemView = {
  id: string;
  content: string;
  source: "text" | "voice";
  processed: boolean;
  createdAt: string;
  /** The email or message the item was captured from. */
  link?: { provider: string; url: string | null } | null;
};

export type InboxCursor = {
  createdAt: string;
  id: string;
};

export type InboxListState = {
  items: InboxItemView[];
  totalUnprocessed: number;
  totalProcessed: number;
  hasMoreUnprocessed: boolean;
  hasMoreProcessed: boolean;
  unprocessedCursor: InboxCursor | null;
  processedCursor: InboxCursor | null;
};

export function mergeSortedInbox(existing: InboxItemView[], incoming: InboxItemView[]): InboxItemView[] {
  const byId = new Map<string, InboxItemView>();
  for (const item of existing) byId.set(item.id, item);
  for (const item of incoming) byId.set(item.id, item);
  return [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

export function applyInboxPage(
  state: InboxListState,
  bucket: "unprocessed" | "processed",
  fetched: InboxItemView[],
  effectivePageSize: number,
): InboxListState {
  const more = fetched.length > effectivePageSize;
  const page = more ? fetched.slice(0, effectivePageSize) : fetched;
  const tail = page.at(-1);
  const nextCursor = tail ? { createdAt: tail.createdAt, id: tail.id } : null;
  const items = page.length > 0 ? mergeSortedInbox(state.items, page) : state.items;

  if (bucket === "processed") {
    return {
      ...state,
      items,
      hasMoreProcessed: more,
      processedCursor: nextCursor,
    };
  }
  return {
    ...state,
    items,
    hasMoreUnprocessed: more,
    unprocessedCursor: nextCursor,
  };
}

export function applyInboxCapture(state: InboxListState, created: InboxItemView): InboxListState {
  return {
    ...state,
    items: mergeSortedInbox(state.items, [created]),
    totalUnprocessed: state.totalUnprocessed + 1,
  };
}

export function applyInboxConvert(state: InboxListState, updated: InboxItemView): InboxListState {
  return {
    ...state,
    items: state.items.map((item) => (item.id === updated.id ? updated : item)),
    totalUnprocessed: Math.max(0, state.totalUnprocessed - 1),
    totalProcessed: state.totalProcessed + 1,
  };
}

export function applyInboxDelete(state: InboxListState, deleted: InboxItemView): InboxListState {
  return {
    ...state,
    items: state.items.filter((item) => item.id !== deleted.id),
    totalUnprocessed: deleted.processed ? state.totalUnprocessed : Math.max(0, state.totalUnprocessed - 1),
    totalProcessed: deleted.processed ? Math.max(0, state.totalProcessed - 1) : state.totalProcessed,
  };
}
