"use client";

import { FileText, Video } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useShell } from "@/components/shell/shell-context";
import { errorText } from "@/i18n/error-text";
import { useFormat } from "@/i18n/use-format";
import { apiFetch } from "@/lib/client-api";
import type { CalendarEventView } from "@/services/integrations/calendar-events";

const ACTION =
  "inline-flex items-center gap-1 rounded-lg border border-line px-2 py-1 text-xs font-medium hover:bg-bg disabled:opacity-60";

export function useEventTime() {
  const { t } = useTranslation("calendar");
  const fmt = useFormat();
  return (event: CalendarEventView) => {
    if (event.isAllDay) return t("events.allDay");
    const time = (iso: string) => fmt.date(iso, { hour: "numeric", minute: "2-digit" });
    return `${time(event.startsAt)} – ${time(event.endsAt)}`;
  };
}

/** Meetings with their join link and note. */
export function EventList({ events }: { events: CalendarEventView[] }) {
  const { t } = useTranslation(["calendar", "errors"]);
  const eventTime = useEventTime();
  const router = useRouter();
  const { notify } = useShell();
  const [creating, setCreating] = useState<string | null>(null);

  async function createNote(id: string) {
    setCreating(id);
    try {
      const { pageId } = await apiFetch<{ pageId: string }>(`/api/integrations/events/${id}/note`, {
        method: "POST",
        body: {},
      });
      router.push(`/notes?id=${pageId}`);
    } catch (cause) {
      notify(errorText(t, cause, t("events.noteError")));
      setCreating(null);
    }
  }

  return (
    <ul className="divide-y divide-line">
      {events.map((event) => (
        <li key={event.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
          <div className="min-w-0 flex-1 basis-44">
            <p className="text-sm font-medium break-words text-fg" dir="auto">
              {event.title || t("events.untitled")}
            </p>
            <p className="mt-0.5 text-xs text-muted">
              <bdi>{eventTime(event)}</bdi>
              {event.location && (
                <>
                  {" · "}
                  <bdi>{event.location}</bdi>
                </>
              )}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {event.joinUrl && (
              <a className={ACTION} href={event.joinUrl} target="_blank" rel="noopener noreferrer">
                <Video className="size-3.5" aria-hidden="true" />
                {t("events.join")}
              </a>
            )}
            {event.linkedPageId ? (
              <Link className={ACTION} href={`/notes?id=${event.linkedPageId}`}>
                <FileText className="size-3.5" aria-hidden="true" />
                {t("events.openNote")}
              </Link>
            ) : (
              <button type="button" className={ACTION} disabled={creating !== null} onClick={() => void createNote(event.id)}>
                <FileText className="size-3.5" aria-hidden="true" />
                {t("events.newNote")}
              </button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
