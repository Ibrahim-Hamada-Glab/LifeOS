"use client";

import {
  CheckCircle2,
  FileText,
  Inbox,
  Mic,
  MicOff,
  Plus,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useState, type FormEvent, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { useShell } from "@/components/shell/shell-context";
import { errorText } from "@/i18n/error-text";
import { useFormat } from "@/i18n/use-format";
import { apiFetch } from "@/lib/client-api";
import { DEFAULT_LIST_LIMIT, MAX_INBOX_CONTENT, MAX_LIST_LIMIT } from "@/lib/limits";
import { useSpeechCapture } from "./use-speech-capture";

export type InboxItemView = {
  id: string;
  content: string;
  source: "text" | "voice";
  processed: boolean;
  createdAt: string;
};

export type InboxCursor = {
  createdAt: string;
  id: string;
};

type InboxTab = "unprocessed" | "processed" | "all";

function mergeSortedInbox(existing: InboxItemView[], incoming: InboxItemView[]): InboxItemView[] {
  const byId = new Map<string, InboxItemView>();
  for (const item of existing) byId.set(item.id, item);
  for (const item of incoming) byId.set(item.id, item);
  return [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

export function InboxWorkspace({
  initialItems,
  initialUnprocessedTotal,
  initialProcessedTotal,
  initialHasMoreUnprocessed = false,
  initialHasMoreProcessed = false,
  initialUnprocessedCursor = null,
  initialProcessedCursor = null,
  pageSize = DEFAULT_LIST_LIMIT,
}: {
  initialItems: InboxItemView[];
  initialUnprocessedTotal?: number;
  initialProcessedTotal?: number;
  initialHasMoreUnprocessed?: boolean;
  initialHasMoreProcessed?: boolean;
  initialUnprocessedCursor?: InboxCursor | null;
  initialProcessedCursor?: InboxCursor | null;
  pageSize?: number;
}) {
  const { t } = useTranslation(["inbox", "common"]);
  const fmt = useFormat();
  const { notify, setInboxCount } = useShell();
  const inputId = useId();

  const computedUnprocessed = useMemo(() => initialItems.filter((item) => !item.processed).length, [initialItems]);
  const computedProcessed = initialItems.length - computedUnprocessed;

  const [items, setItems] = useState<InboxItemView[]>(initialItems);
  const [totalUnprocessed, setTotalUnprocessed] = useState(initialUnprocessedTotal ?? computedUnprocessed);
  const [totalProcessed, setTotalProcessed] = useState(initialProcessedTotal ?? computedProcessed);
  const [hasMoreUnprocessed, setHasMoreUnprocessed] = useState(initialHasMoreUnprocessed);
  const [hasMoreProcessed, setHasMoreProcessed] = useState(initialHasMoreProcessed);
  const [unprocessedCursor, setUnprocessedCursor] = useState<InboxCursor | null>(initialUnprocessedCursor);
  const [processedCursor, setProcessedCursor] = useState<InboxCursor | null>(initialProcessedCursor);
  const [loadingMore, setLoadingMore] = useState<"unprocessed" | "processed" | null>(null);
  const [tab, setTab] = useState<InboxTab>("unprocessed");
  const [draft, setDraft] = useState("");
  const [draftSource, setDraftSource] = useState<"text" | "voice">("text");
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    setItems(initialItems);
    setTotalUnprocessed(initialUnprocessedTotal ?? initialItems.filter((item) => !item.processed).length);
    setTotalProcessed(initialProcessedTotal ?? initialItems.filter((item) => item.processed).length);
    setHasMoreUnprocessed(initialHasMoreUnprocessed);
    setHasMoreProcessed(initialHasMoreProcessed);
    setUnprocessedCursor(initialUnprocessedCursor);
    setProcessedCursor(initialProcessedCursor);
  }, [
    initialItems,
    initialUnprocessedTotal,
    initialProcessedTotal,
    initialHasMoreUnprocessed,
    initialHasMoreProcessed,
    initialUnprocessedCursor,
    initialProcessedCursor,
  ]);

  useEffect(() => {
    setInboxCount(totalUnprocessed);
  }, [totalUnprocessed, setInboxCount]);

  const appendSpeech = useCallback((chunk: string) => {
    setDraftSource("voice");
    setDraft((prev) => (prev.trim() ? `${prev.trim()} ${chunk}` : chunk).slice(0, MAX_INBOX_CONTENT));
  }, []);

  const speech = useSpeechCapture({
    defaultLang: fmt.language === "ar" ? "ar-SA" : "en-US",
    onTranscript: appendSpeech,
  });

  const visibleItems = useMemo(() => {
    if (tab === "unprocessed") return items.filter((item) => !item.processed);
    if (tab === "processed") return items.filter((item) => item.processed);
    return items;
  }, [items, tab]);

  async function submitCapture() {
    const hasInterim = Boolean(speech.interimText.trim());
    const combined = (hasInterim ? `${draft} ${speech.interimText}` : draft).trim().slice(0, MAX_INBOX_CONTENT);
    if (!combined || creating) return;
    const effectiveSource: "text" | "voice" = hasInterim ? "voice" : draftSource;
    if (hasInterim) {
      // Commit interim dictation into state before stopping so a failed save never loses it.
      setDraft(combined);
      setDraftSource("voice");
    }
    if (speech.listening) speech.stop({ commitInterim: false });
    setCreating(true);
    try {
      const created = await apiFetch<InboxItemView>("/api/inbox", {
        method: "POST",
        body: { content: combined, source: effectiveSource },
      });
      setItems((prev) => mergeSortedInbox(prev, [created]));
      setTotalUnprocessed((count) => count + 1);
      setDraft("");
      setDraftSource("text");
      notify(t("quickCapture.savedNotice"));
    } catch (cause) {
      notify(errorText(t, cause, t("quickCapture.saveError")));
    } finally {
      setCreating(false);
    }
  }

  async function handleLoadMore(bucket: "unprocessed" | "processed") {
    const cursor = bucket === "processed" ? processedCursor : unprocessedCursor;
    const hasMore = bucket === "processed" ? hasMoreProcessed : hasMoreUnprocessed;
    if (loadingMore || !hasMore || !cursor) return;
    const fetchLimit = Math.min(MAX_LIST_LIMIT, pageSize + 1);
    const effectivePageSize = fetchLimit - 1;
    setLoadingMore(bucket);
    try {
      const next = await apiFetch<InboxItemView[]>(
        `/api/inbox?${new URLSearchParams({
          processed: bucket === "processed" ? "true" : "false",
          limit: String(fetchLimit),
          beforeCreatedAt: cursor.createdAt,
          beforeId: cursor.id,
        })}`,
      );
      const more = next.length > effectivePageSize;
      const page = more ? next.slice(0, effectivePageSize) : next;
      const tail = page.at(-1);
      const nextCursor = tail ? { createdAt: tail.createdAt, id: tail.id } : null;
      if (bucket === "processed") {
        setHasMoreProcessed(more);
        setProcessedCursor(nextCursor);
      } else {
        setHasMoreUnprocessed(more);
        setUnprocessedCursor(nextCursor);
      }
      if (page.length > 0) {
        setItems((prev) => mergeSortedInbox(prev, page));
      }
    } catch (cause) {
      notify(errorText(t, cause, t("notices.loadMoreError")));
    } finally {
      setLoadingMore(null);
    }
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitCapture();
  }

  function handleDraftKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      void submitCapture();
    }
  }

  async function handleConvert(id: string, target: "task" | "note") {
    if (busyId) return;
    setBusyId(id);
    try {
      const result = await apiFetch<{ inboxItem: InboxItemView }>(`/api/inbox/${id}/convert`, {
        method: "POST",
        body: { target },
      });
      setItems((prev) => prev.map((item) => (item.id === id ? result.inboxItem : item)));
      setTotalUnprocessed((count) => Math.max(0, count - 1));
      setTotalProcessed((count) => count + 1);
      notify(target === "task" ? t("notices.convertedTask") : t("notices.convertedNote"));
    } catch (cause) {
      notify(errorText(t, cause, t("notices.convertError")));
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(item: InboxItemView) {
    if (busyId) return;
    setBusyId(item.id);
    try {
      await apiFetch<void>(`/api/inbox/${item.id}`, { method: "DELETE" });
      setItems((prev) => prev.filter((entry) => entry.id !== item.id));
      if (item.processed) setTotalProcessed((count) => Math.max(0, count - 1));
      else setTotalUnprocessed((count) => Math.max(0, count - 1));
      notify(t("notices.deleted"));
    } catch (cause) {
      notify(errorText(t, cause, t("notices.deleteError")));
    } finally {
      setBusyId(null);
    }
  }

  const totalAll = totalUnprocessed + totalProcessed;
  const showLoadMoreUnprocessed = hasMoreUnprocessed && tab !== "processed";
  const showLoadMoreProcessed = hasMoreProcessed && tab !== "unprocessed";

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
            <span className="rounded-full bg-indigo-500/15 px-2.5 py-0.5 text-xs font-medium text-accent-fg">
              <bdi>{t("unprocessedCount", { count: totalUnprocessed })}</bdi>
            </span>
          </div>
          <p className="mt-0.5 text-sm text-muted">{t("subtitle")}</p>
        </div>

        <div
          role="group"
          aria-label={t("title")}
          className="inline-flex self-start rounded-xl border border-line bg-surface p-1 text-xs font-medium"
        >
          {(
            [
              { id: "unprocessed", label: t("tabs.unprocessed"), count: totalUnprocessed },
              { id: "processed", label: t("tabs.processed"), count: totalProcessed },
              { id: "all", label: t("tabs.all"), count: totalAll },
            ] as const
          ).map((entry) => (
            <button
              key={entry.id}
              type="button"
              aria-pressed={tab === entry.id}
              onClick={() => setTab(entry.id)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 ${
                tab === entry.id ? "bg-indigo-500/15 text-accent-fg" : "text-muted hover:text-fg"
              }`}
            >
              <span>{entry.label}</span>
              <span className="rounded-full bg-bg px-1.5 py-0.2 text-[11px]">{entry.count}</span>
            </button>
          ))}
        </div>
      </header>

      {/* Inline Quick Capture Box */}
      <form onSubmit={handleFormSubmit} className="space-y-2.5 rounded-2xl border border-line bg-surface p-4">
        <label htmlFor={inputId} className="sr-only">
          {t("quickCapture.inputLabel")}
        </label>
        <textarea
          id={inputId}
          rows={2}
          dir="auto"
          maxLength={MAX_INBOX_CONTENT}
          value={draft}
          onChange={(event) => {
            const next = event.target.value;
            setDraft(next);
            if (!next.trim()) setDraftSource("text");
          }}
          onKeyDown={handleDraftKeyDown}
          placeholder={t("quickCapture.placeholder")}
          className="w-full resize-none rounded-xl border border-line bg-bg p-3 text-sm text-fg outline-none placeholder:text-muted focus:border-accent"
        />

        {speech.listening && (
          <p className="flex items-center gap-2 text-xs text-rose-600 dark:text-rose-400">
            <span className="size-2 rounded-full bg-rose-500 motion-safe:animate-pulse" aria-hidden="true" />
            <span>{speech.interimText ? `${t("voice.listening")} ${speech.interimText}` : t("voice.listening")}</span>
          </p>
        )}

        {speech.errorKind && (
          <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
            {speech.errorKind === "denied" ? t("voice.denied") : t("voice.error")}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {speech.supported ? (
              <>
                <button
                  type="button"
                  onClick={speech.toggle}
                  aria-pressed={speech.listening}
                  aria-label={speech.listening ? t("voice.stop") : t("voice.start")}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium ${
                    speech.listening
                      ? "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300"
                      : "border-line bg-bg text-muted hover:border-accent hover:text-fg"
                  }`}
                >
                  {speech.listening ? (
                    <MicOff className="size-3.5" aria-hidden="true" />
                  ) : (
                    <Mic className="size-3.5" aria-hidden="true" />
                  )}
                  <span>{speech.listening ? t("voice.stop") : t("voice.start")}</span>
                </button>
                <button
                  type="button"
                  onClick={speech.toggleLanguage}
                  disabled={speech.listening}
                  aria-label={t("voice.languageAria")}
                  className="h-9 rounded-lg border border-line bg-bg px-2 text-xs font-semibold text-muted hover:border-accent hover:text-fg disabled:opacity-50"
                >
                  {speech.speechLang === "ar-SA" ? "AR" : "EN"}
                </button>
              </>
            ) : (
              <span className="text-xs text-muted">{t("quickCapture.hint")}</span>
            )}
          </div>

          <button
            type="submit"
            disabled={creating || (!draft.trim() && !speech.interimText.trim())}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          >
            <Plus className="size-4" aria-hidden="true" />
            <span>{t("quickCapture.save")}</span>
          </button>
        </div>
      </form>

      {/* Inbox Items List */}
      <section className="overflow-hidden rounded-2xl border border-line bg-surface">
        {visibleItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 p-10 text-center">
            <Inbox className="size-8 text-muted/60" aria-hidden="true" />
            <p className="text-sm text-muted">{t(`empty.${tab}`)}</p>
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {visibleItems.map((item) => {
              const busy = busyId === item.id;
              return (
                <li
                  key={item.id}
                  className={`flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-start ${
                    item.processed ? "opacity-70" : ""
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <p
                      dir="auto"
                      className={`whitespace-pre-wrap break-words text-sm leading-relaxed ${
                        item.processed ? "text-muted line-through" : "text-fg"
                      }`}
                    >
                      {item.content}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                      <time dateTime={item.createdAt}>
                        {fmt.date(item.createdAt, {
                          month: "short",
                          day: "numeric",
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </time>
                      {item.source === "voice" && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-indigo-500/10 px-1.5 py-0.5 text-[11px] font-medium text-accent-fg">
                          <Mic className="size-3" aria-hidden="true" />
                          <span>{t("voice.badge")}</span>
                        </span>
                      )}
                      {item.processed && (
                        <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                          {t("badges.processed")}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {!item.processed && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleConvert(item.id, "task")}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 text-xs font-medium text-fg hover:border-accent hover:text-accent-fg disabled:opacity-50"
                        >
                          <CheckCircle2 className="size-3.5" aria-hidden="true" />
                          <span>{t("actions.toTask")}</span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleConvert(item.id, "note")}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-bg px-2.5 text-xs font-medium text-fg hover:border-accent hover:text-accent-fg disabled:opacity-50"
                        >
                          <FileText className="size-3.5" aria-hidden="true" />
                          <span>{t("actions.toNote")}</span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDelete(item)}
                      aria-label={t("actions.delete")}
                      title={t("actions.delete")}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-bg px-2.5 text-xs font-medium text-muted hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-600 disabled:opacity-50 dark:hover:text-rose-400"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                      <span>{t("actions.delete")}</span>
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {(showLoadMoreUnprocessed || showLoadMoreProcessed) && (
          <div className="flex flex-wrap justify-center gap-2 border-t border-line p-3">
            {showLoadMoreUnprocessed && (
              <button
                type="button"
                disabled={loadingMore !== null}
                onClick={() => void handleLoadMore("unprocessed")}
                className="h-9 rounded-lg border border-line bg-bg px-4 text-xs font-medium text-muted hover:border-accent hover:text-fg disabled:opacity-50"
              >
                {loadingMore === "unprocessed" ? t("common:labels.loading") : t("actions.loadMoreUnprocessed")}
              </button>
            )}
            {showLoadMoreProcessed && (
              <button
                type="button"
                disabled={loadingMore !== null}
                onClick={() => void handleLoadMore("processed")}
                className="h-9 rounded-lg border border-line bg-bg px-4 text-xs font-medium text-muted hover:border-accent hover:text-fg disabled:opacity-50"
              >
                {loadingMore === "processed" ? t("common:labels.loading") : t("actions.loadMore")}
              </button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
