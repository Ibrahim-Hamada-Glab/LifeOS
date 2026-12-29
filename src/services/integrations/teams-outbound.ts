import { createI18n } from "@/i18n/create-i18n";
import { formatDate } from "@/i18n/format";
import type { Language } from "@/i18n/languages";
import { loadResources } from "@/i18n/load";
import { getActiveTimeZone, todayLocal } from "@/lib/date";
import { InvalidInputError } from "@/services/errors";
import { listHabitLogs, listHabits } from "@/services/habits";
import { getOwnerDb } from "@/services/scope";
import { getSettings } from "@/services/settings";
import { listTasks } from "@/services/tasks";
import { listConnectedEvents } from "./calendar-events";
import { assertTeamsWebhookUrl, getTeamsConfig } from "./config";

const SEND_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;
/** Teams refuses messages over about 28 KB, so long days are summarized. */
const MAX_LISTED = 15;
const MAX_LINE = 200;

export type Briefing = {
  /** YYYY-MM-DD */
  date: string;
  tasks: { title: string; overdue: boolean }[];
  /** Null when no calendar is connected. */
  meetings: { title: string; startsAt: string; isAllDay: boolean }[] | null;
  habits: { done: number; total: number };
};

/** Today's open tasks (due or overdue), meetings and habit progress. */
export async function collectBriefing(): Promise<Briefing> {
  const today = todayLocal();
  const [tasks, meetings, habits, logs] = await Promise.all([
    listTasks({ open: true, dueTo: today }),
    listConnectedEvents(today, today),
    listHabits(),
    listHabitLogs({ from: today, to: today }),
  ]);
  return {
    date: today,
    tasks: tasks
      .map((task) => ({ title: task.title, overdue: task.dueDate! < today }))
      .sort((a, b) => Number(b.overdue) - Number(a.overdue)),
    meetings: meetings?.map(({ title, startsAt, isAllDay }) => ({ title, startsAt, isAllDay })) ?? null,
    habits: { done: logs.filter((log) => log.completed).length, total: habits.length },
  };
}

const heading = (text: string) => ({ type: "TextBlock", text, weight: "Bolder", wrap: true, spacing: "Medium" });
const note = (text: string) => ({ type: "TextBlock", text, isSubtle: true, wrap: true, spacing: "Small" });
/** A RichTextBlock shows text as written, so a title cannot add links or other Markdown to the card. */
const line = (text: string) => ({
  type: "RichTextBlock",
  spacing: "Small",
  inlines: [{ type: "TextRun", text: text.length > MAX_LINE ? `${text.slice(0, MAX_LINE)}…` : text }],
});

/** The message a Teams workflow webhook expects: one Adaptive Card. */
export async function buildBriefingMessage(briefing: Briefing, language: Language) {
  const i18n = createI18n(language, await loadResources(language));
  const t = i18n.getFixedT(language, "dashboard");
  const tCalendar = i18n.getFixedT(language, "calendar");

  const section = (title: string, lines: string[], empty: string) => [
    heading(title),
    ...(lines.length === 0 ? [note(empty)] : lines.slice(0, MAX_LISTED).map(line)),
    ...(lines.length > MAX_LISTED ? [note(t("teamsBriefing.more", { count: lines.length - MAX_LISTED }))] : []),
  ];
  const timeZone = getActiveTimeZone();
  const date = formatDate(language, new Date(`${briefing.date}T12:00:00Z`), { dateStyle: "full", timeZone: "UTC" });
  const tasks = briefing.tasks.map((task) =>
    task.overdue ? `• ${task.title} (${t("teamsBriefing.overdue")})` : `• ${task.title}`,
  );
  const meetings = briefing.meetings?.map((meeting) => {
    const time = meeting.isAllDay
      ? t("teamsBriefing.allDay")
      : formatDate(language, meeting.startsAt, { timeStyle: "short", timeZone });
    return `• ${time} · ${meeting.title || tCalendar("events.untitled")}`;
  });

  return {
    type: "message",
    attachments: [
      {
        contentType: "application/vnd.microsoft.card.adaptive",
        contentUrl: null,
        content: {
          $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
          type: "AdaptiveCard",
          version: "1.5",
          msteams: { width: "Full" },
          body: [
            {
              type: "Container",
              rtl: language === "ar",
              items: [
                { type: "TextBlock", text: t("teamsBriefing.title"), size: "Large", weight: "Bolder", wrap: true },
                note(date),
                ...section(t("teamsBriefing.tasks"), tasks, t("teamsBriefing.noTasks")),
                ...(meetings ? section(t("teamsBriefing.meetings"), meetings, t("teamsBriefing.noMeetings")) : []),
                ...(briefing.habits.total > 0
                  ? [heading(t("teamsBriefing.habits")), line(t("teamsBriefing.habitsProgress", briefing.habits))]
                  : []),
              ],
            },
          ],
        },
      },
    ],
  };
}

/**
 * Posts to the workflow, following a redirect only to another allowed host.
 * Errors never carry the address, because it is the credential.
 */
async function postToTeams(webhookUrl: string, body: string) {
  const failed = () => new InvalidInputError("Teams did not accept the briefing", "teamsSendFailed");
  const signal = AbortSignal.timeout(SEND_TIMEOUT_MS);
  let url = assertTeamsWebhookUrl(webhookUrl);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        redirect: "manual",
        signal,
        cache: "no-store",
      });
      if (response.ok) return;
      // Only these two keep the method and body.
      const location = response.status === 307 || response.status === 308 ? response.headers.get("location") : null;
      if (!location) break;
      url = assertTeamsWebhookUrl(new URL(location, url).href);
    }
  } catch {
    throw failed();
  }
  throw failed();
}

async function send(webhookUrl: string) {
  const [briefing, { language }] = await Promise.all([collectBriefing(), getSettings()]);
  await postToTeams(webhookUrl, JSON.stringify(await buildBriefingMessage(briefing, language)));
  return {
    status: "sent" as const,
    tasks: briefing.tasks.length,
    meetings: briefing.meetings?.length ?? 0,
    habits: briefing.habits,
  };
}

/** Sends the briefing now, whether or not the daily schedule is on. */
export async function sendBriefing() {
  await getOwnerDb();
  const { webhookUrl } = await getTeamsConfig();
  if (!webhookUrl) throw new InvalidInputError("No Teams webhook is connected yet", "teamsNotConfigured");
  return send(webhookUrl);
}

/** The daily job. Does nothing unless a webhook is saved and the schedule is on. */
export async function sendScheduledBriefing() {
  const { webhookUrl, briefingEnabled } = await getTeamsConfig();
  return webhookUrl && briefingEnabled ? send(webhookUrl) : { status: "skipped" as const };
}
