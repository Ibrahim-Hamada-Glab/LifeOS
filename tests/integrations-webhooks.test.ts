import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAllData, exportBackup, importBackup, upgradeBackup } from "@/app/api/backup/backup";
import { GET as cronRoute } from "@/app/api/cron/integrations/route";
import { POST as briefingRoute } from "@/app/api/integrations/briefing/route";
import { PATCH as patchSettings } from "@/app/api/integrations/settings/route";
import { POST as webhookRoute } from "@/app/api/integrations/webhook/route";
import { getDb } from "@/db/client";
import { externalLinks, inboxItems, tenants } from "@/db/schema";
import { createGuestSession, GUEST_COOKIE } from "@/lib/auth";
import { MAX_INBOX_CONTENT } from "@/lib/limits";
import { runAsTenant } from "@/lib/tenant";
import { todayLocal } from "@/lib/date";
import { proxy } from "@/proxy";
import { GuestNotAllowedError, InvalidInputError } from "@/services/errors";
import { createHabit } from "@/services/habits";
import { convertToNote, convertToTask, deleteInboxItem, listInboxItems } from "@/services/inbox";
import {
  assertTeamsWebhookUrl,
  disconnectTeams,
  getPublicIntegrationSettings,
  getTeamsConfig,
  getWebhookSecret,
  revokeWebhookSecret,
  rotateWebhookSecret,
  saveTeamsConfig,
} from "@/services/integrations/config";
import { listTaskLinks } from "@/services/integrations/source-links";
import { buildBriefingMessage, sendBriefing } from "@/services/integrations/teams-outbound";
import { deletePage } from "@/services/pages";
import { createTask, deleteTask } from "@/services/tasks";
import { updateSettings } from "@/services/settings";

/** Stands in for the cookies of a real request, which only exist inside Next.js. Here nobody is logged in. */
vi.mock("next/headers.js", () => ({ cookies: async () => ({ get: () => undefined }) }));

const TEAMS_URL = "https://prod-00.westus.logic.azure.com:443/workflows/abc/triggers/manual/paths/invoke?sig=topsecretsig";
const context = { params: Promise.resolve({}) };

const EMAIL = {
  type: "outlook_email",
  externalId: "AAMk-1",
  subject: "Sign the contract",
  sender: "Sara <sara@example.com>",
  snippet: "Please sign before Friday.",
  webLink: "https://outlook.office365.com/owa/?ItemID=1",
};
const MESSAGE = {
  type: "teams_message",
  externalId: "1700000000000",
  sender: "Omar",
  channel: "General",
  snippet: "Can you review the build?",
  webLink: "https://teams.microsoft.com/l/message/19:abc/1700000000000",
};

function deliver(body: unknown, authorization?: string) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (authorization) headers.Authorization = authorization;
  return webhookRoute(
    new Request("https://lifeos.example.com/api/integrations/webhook", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    }),
    context,
  );
}
const send = async (body: unknown) => deliver(body, `Bearer ${(await getWebhookSecret())!}`);
const links = async () => (await getDb()).select().from(externalLinks).all();
const inbox = () => listInboxItems();

const jsonRequest = (url: string, method: string, body: unknown, type = "application/json") =>
  new Request(url, { method, headers: { "Content-Type": type }, body: JSON.stringify(body) });
const cron = (authorization?: string) =>
  cronRoute(
    new Request("https://lifeos.example.com/api/cron/integrations", {
      headers: authorization ? { authorization } : {},
    }),
    context,
  );

function serveTeams(...responses: Response[]) {
  const fetched = vi.fn(async (_url: URL, _init: RequestInit) => responses.shift() ?? new Response(null, { status: 202 }));
  vi.stubGlobal("fetch", fetched);
  return fetched;
}

beforeAll(() => {
  process.env.LIFEOS_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "lifeos-hooks-")), "test.db");
});
beforeEach(async () => {
  await clearAllData();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
afterAll(async () => {
  (await getDb()).$client.close();
});

describe("the inbound webhook", () => {
  it("refuses a missing, wrong, or unconfigured token with 401 without revealing configuration state", async () => {
    expect((await deliver(EMAIL)).status).toBe(401);
    const unconfigured = await deliver(EMAIL, "Bearer anything");
    expect(unconfigured.status).toBe(401);

    const old = await rotateWebhookSecret();
    await rotateWebhookSecret();
    for (const authorization of [undefined, "Bearer wrong", `Bearer ${old}`, `Basic ${old}`]) {
      expect((await deliver(EMAIL, authorization)).status).toBe(401);
    }
    expect((await send(EMAIL)).status).toBe(201);

    const current = (await getWebhookSecret())!;
    await revokeWebhookSecret();
    expect((await deliver(EMAIL, `Bearer ${current}`)).status).toBe(401);
  });

  it("captures emails and messages into the inbox with their source links", async () => {
    await rotateWebhookSecret();
    expect((await send(EMAIL)).status).toBe(201);
    expect((await send(MESSAGE)).status).toBe(201);
    const items = await inbox();
    expect(items.map(({ content, link }) => ({ content, link }))).toEqual(
      expect.arrayContaining([
        {
          content: "Sign the contract\nSara <sara@example.com>\n\nPlease sign before Friday.",
          link: { provider: "outlook", url: EMAIL.webLink },
        },
        { content: "Can you review the build?\n\nOmar · General", link: { provider: "teams", url: MESSAGE.webLink } },
      ]),
    );
  });

  it("adds a repeated delivery only once, also when they arrive together", async () => {
    await rotateWebhookSecret();
    const responses = await Promise.all([send(EMAIL), send(EMAIL)]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 201]);
    expect((await send(EMAIL)).status).toBe(200);
    // The same id from another kind of source is another item.
    expect((await send({ ...MESSAGE, externalId: EMAIL.externalId })).status).toBe(201);
    expect(await inbox()).toHaveLength(2);
    expect(await links()).toHaveLength(2);
  });

  it("accepts empty optional values and cuts long text without splitting an emoji", async () => {
    await rotateWebhookSecret();
    const long = { ...MESSAGE, sender: "", channel: null, webLink: "", snippet: `a${"😀".repeat(MAX_INBOX_CONTENT)}` };
    expect((await send(long)).status).toBe(201);
    const [item] = await inbox();
    expect(item.content.length).toBe(MAX_INBOX_CONTENT - 1);
    expect(item.content).not.toMatch(/[\uD800-\uDBFF]$/);
    expect(item.link).toEqual({ provider: "teams", url: null });
  });

  it.each([
    "http://outlook.office.com/x",
    "https://evil.example/x",
    "https://outlook.office.com.evil.example/x",
    "https://user:pass@teams.microsoft.com/x",
    "https://teams.microsoft.com:8443/x",
    "javascript:alert(1)",
  ])("refuses the link %s", async (webLink) => {
    await rotateWebhookSecret();
    expect((await send({ ...EMAIL, webLink })).status).toBe(400);
    expect(await inbox()).toEqual([]);
  });

  it("refuses unknown fields and types", async () => {
    await rotateWebhookSecret();
    expect((await send({ ...EMAIL, extra: 1 })).status).toBe(400);
    expect((await send({ ...EMAIL, type: "sms" })).status).toBe(400);
    expect((await send({ ...MESSAGE, snippet: "" })).status).toBe(400);
  });
});

describe("source links after capture", () => {
  beforeEach(async () => {
    await rotateWebhookSecret();
  });
  const captured = async (payload: typeof EMAIL | typeof MESSAGE) => {
    const response = await send(payload);
    return ((await response.json()) as { inboxItemId: string }).inboxItemId;
  };

  it("moves the link to the task, and deleting the task removes it", async () => {
    const { task } = await convertToTask(await captured(EMAIL));
    expect(await listTaskLinks()).toEqual({
      [task.id]: { provider: "outlook", number: "", url: EMAIL.webLink, state: "" },
    });
    // A retry still finds the link, so nothing is added again.
    expect((await send(EMAIL)).status).toBe(200);
    expect(await inbox()).toHaveLength(1);
    await deleteTask(task.id);
    expect(await links()).toEqual([]);
  });

  it("moves the link to the note, and deleting the note removes it", async () => {
    const { note } = await convertToNote(await captured(MESSAGE));
    expect(await links()).toMatchObject([{ pageId: note.id, inboxItemId: null, taskId: null }]);
    await deletePage(note.id);
    expect(await links()).toEqual([]);
  });

  it("removes the link with its inbox item", async () => {
    await deleteInboxItem(await captured(EMAIL));
    expect(await links()).toEqual([]);
  });

  it("keeps links through a backup, and upgrades the links of an older one", async () => {
    await convertToTask(await captured(EMAIL));
    await captured(MESSAGE);
    const backup = await exportBackup();
    expect(JSON.stringify(backup)).not.toContain((await getWebhookSecret())!);
    await importBackup(backup);
    expect(await links()).toHaveLength(2);
    expect(await getWebhookSecret()).not.toBeNull();

    // The layout before migration 0009, which could only link tasks and had no externalMetadata column.
    const [link] = backup.data.externalLinks.filter((row) => row.taskId);
    const { taskId, inboxItemId: _inbox, pageId: _page, externalMetadata: _meta, ...rest } = link;
    const snapshot = { title: "Sign", status: "todo", priority: "medium", dueDate: null };
    const older = {
      ...backup,
      schemaVersion: readMigrationFiles({ migrationsFolder: "drizzle" }).length - 2,
      data: {
        ...backup.data,
        // Back then every link was a synced work item, which always has a snapshot.
        externalLinks: [{ ...rest, syncedSnapshot: JSON.stringify(snapshot), entityType: "task", entityId: taskId }],
      },
    };
    expect((await upgradeBackup(older)).externalLinks).toMatchObject([{ taskId, inboxItemId: null, pageId: null }]);

    const twoTargets = { ...link, inboxItemId: backup.data.inboxItems[0].id };
    await expect(importBackup({ ...backup, data: { ...backup.data, externalLinks: [twoTargets] } })).rejects.toThrow(
      InvalidInputError,
    );
  });

  it("shows guests no link", async () => {
    await captured(EMAIL);
    const db = await getDb();
    await db.insert(tenants).values({ id: "guest-links" }).run();
    await db.insert(inboxItems).values({ tenantId: "guest-links", content: "Guest thought" }).run();
    await runAsTenant("guest-links", async () => {
      expect((await listInboxItems()).map(({ content, link }) => ({ content, link }))).toEqual([
        { content: "Guest thought", link: null },
      ]);
    });
    await db.delete(tenants).where(eq(tenants.id, "guest-links")).run();
  });
});

describe("secrets and settings", () => {
  it("shows only hints, leaves them out of backups and forgets them on clear", async () => {
    const response = await patchSettings(
      jsonRequest("http://localhost/api/integrations/settings", "PATCH", { webhookSecret: "rotate" }),
      context,
    );
    const { secret, webhook } = await response.json();
    expect(webhook).toEqual({ configured: true, hint: `…${secret.slice(-4)}` });
    await saveTeamsConfig({ webhookUrl: TEAMS_URL, briefingEnabled: true });

    const shown = await getPublicIntegrationSettings();
    expect(shown.teams).toEqual({ configured: true, hint: "prod-00.westus.logic.azure.com/…", briefingEnabled: true });
    const backup = await exportBackup();
    for (const hidden of [secret, "topsecretsig"]) {
      expect(JSON.stringify(shown)).not.toContain(hidden);
      expect(JSON.stringify(backup)).not.toContain(hidden);
    }
    await importBackup(backup);
    expect((await getTeamsConfig()).webhookUrl).toContain("topsecretsig");

    // The schedule can change without typing the address again.
    await saveTeamsConfig({ briefingEnabled: false });
    expect(await getTeamsConfig()).toMatchObject({ briefingEnabled: false });
    await disconnectTeams();
    await expect(saveTeamsConfig({ briefingEnabled: true })).rejects.toMatchObject({ code: "teamsNotConfigured" });

    await clearAllData();
    expect(await getWebhookSecret()).toBeNull();
  });

  it("is refused for guests, in the services and at the proxy", async () => {
    await runAsTenant("guest-1", async () => {
      for (const action of [
        () => rotateWebhookSecret(),
        () => revokeWebhookSecret(),
        () => getPublicIntegrationSettings(),
        () => saveTeamsConfig({ webhookUrl: TEAMS_URL, briefingEnabled: true }),
        () => disconnectTeams(),
        () => sendBriefing(),
        () => listTaskLinks(),
      ]) {
        await expect(action()).rejects.toThrow(GuestNotAllowedError);
      }
    });

    vi.stubEnv("APP_PASSWORD", "correct horse");
    vi.stubEnv("GUEST_MODE", "1");
    const headers = { host: "lifeos.example.com", cookie: `${GUEST_COOKIE}=${createGuestSession("guest-1")}` };
    for (const route of ["briefing", "settings"]) {
      const request = new NextRequest(`https://lifeos.example.com/api/integrations/${route}`, { headers });
      expect(proxy(request).status).toBe(403);
    }
  });
});

describe("the Teams briefing", () => {
  it.each([
    "http://x.logic.azure.com/a",
    "https://logic.azure.com/a",
    "https://x.logic.azure.com.evil.example/a",
    "https://x.logic.azure.com:8443/a",
    "https://user:pass@x.webhook.office.com/a",
    "https://127.0.0.1/a",
  ])("refuses the address %s", (url) => {
    expect(() => assertTeamsWebhookUrl(url)).toThrow(InvalidInputError);
  });

  it.each([
    TEAMS_URL,
    "https://abc.def.environment.api.powerplatform.com/x?sig=1",
    "https://contoso.webhook.office.com/webhookb2/x",
  ])("accepts %s", (url) => {
    expect(() => assertTeamsWebhookUrl(url)).not.toThrow();
  });

  const briefing = {
    date: "2026-03-02",
    tasks: Array.from({ length: 18 }, (_, i) => ({ title: `[Task](https://evil.example) ${i}`, overdue: i === 0 })),
    meetings: [
      { title: "Standup", startsAt: "2026-03-02T09:00:00.000Z", isAllDay: false },
      { title: "", startsAt: "2026-03-02", isAllDay: true },
    ],
    habits: { done: 1, total: 3 },
  };

  it.each([
    ["en", false, ["Today's tasks", "Overdue", "and 3 more", "Today's meetings", "Untitled meeting", "1 of 3 done"]],
    ["ar", true, ["مهام اليوم", "متأخرة", "و3 عناصر أخرى", "اجتماعات اليوم", "اجتماع بلا عنوان", "تم إنجاز 1 من 3"]],
  ] as const)("builds the card in %s", async (language, rtl, texts) => {
    const message = await buildBriefingMessage(briefing, language);
    const card = message.attachments[0].content;
    expect(card.type).toBe("AdaptiveCard");
    expect(card.body[0].rtl).toBe(rtl);
    const json = JSON.stringify(message);
    for (const text of texts) expect(json).toContain(text);
    // Titles are only ever in text runs, which do not read Markdown.
    const markdown = card.body[0].items.filter((item) => item.type === "TextBlock");
    expect(JSON.stringify(markdown)).not.toContain("evil.example");
  });

  it("sends today's work on demand", async () => {
    await updateSettings({ language: "en" });
    await createTask({ title: "Due today", dueDate: todayLocal() });
    await createTask({ title: "Far away", dueDate: "2099-01-01" });
    await createHabit({ title: "Walk" });
    await saveTeamsConfig({ webhookUrl: TEAMS_URL, briefingEnabled: false });
    const fetched = serveTeams();

    const response = await briefingRoute(jsonRequest("http://localhost/api/integrations/briefing", "POST", {}), context);
    expect(await response.json()).toMatchObject({ status: "sent", tasks: 1 });
    const [, init] = fetched.mock.calls[0];
    expect(init).toMatchObject({ method: "POST", redirect: "manual" });
    expect(String(init.body)).toContain("Due today");
    expect(String(init.body)).not.toContain("Far away");
  });

  it("needs a JSON body and a saved webhook", async () => {
    const url = "http://localhost/api/integrations/briefing";
    expect((await briefingRoute(jsonRequest(url, "POST", {}, "text/plain"), context)).status).toBe(415);
    expect(await (await briefingRoute(jsonRequest(url, "POST", {}), context)).json()).toMatchObject({
      code: "teamsNotConfigured",
    });
  });

  it.each([
    new Response(null, { status: 307, headers: { location: "https://evil.example/steal" } }),
    new Response(null, { status: 302, headers: { location: "https://y.logic.azure.com/a" } }),
    new Response("no", { status: 500 }),
  ])("does not follow or accept a bad answer, and never names the address", async (answer) => {
    await saveTeamsConfig({ webhookUrl: TEAMS_URL, briefingEnabled: true });
    const fetched = serveTeams(answer);
    const error = await sendBriefing().catch((cause: Error) => cause);
    expect(error).toMatchObject({ code: "teamsSendFailed" });
    expect((error as Error).message).not.toContain("sig");
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it("follows a redirect to another allowed host", async () => {
    await saveTeamsConfig({ webhookUrl: TEAMS_URL, briefingEnabled: true });
    const fetched = serveTeams(
      new Response(null, { status: 307, headers: { location: "https://y.logic.azure.com/a" } }),
    );
    await expect(sendBriefing()).resolves.toMatchObject({ status: "sent" });
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it("runs the daily job only with CRON_SECRET, and skips it unless turned on", async () => {
    vi.stubEnv("CRON_SECRET", "cron-secret");
    const fetched = serveTeams();
    expect((await cron()).status).toBe(401);
    expect((await cron("Bearer wrong")).status).toBe(401);
    expect(await (await cron("Bearer cron-secret")).json()).toEqual({ status: "skipped" });
    await saveTeamsConfig({ webhookUrl: TEAMS_URL, briefingEnabled: false });
    expect(await (await cron("Bearer cron-secret")).json()).toEqual({ status: "skipped" });
    expect(fetched).not.toHaveBeenCalled();
    await saveTeamsConfig({ briefingEnabled: true });
    expect(await (await cron("Bearer cron-secret")).json()).toMatchObject({ status: "sent" });
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});
