import { sql } from "drizzle-orm";
import { z } from "zod";
import { externalLinks, inboxItems, OWNER_TENANT } from "@/db/schema";
import { hasBearer } from "@/lib/auth";
import { MAX_INBOX_CONTENT } from "@/lib/limits";
import { InvalidInputError, NotLoggedInError } from "@/services/errors";
import { getOwnerDb } from "@/services/scope";
import { getWebhookSecret } from "./config";

/** Where Outlook on the web and Teams open an email or a message. */
const SOURCE_LINK_HOSTS = new Set([
  "outlook.office365.com",
  "outlook.office.com",
  "outlook.live.com",
  "teams.microsoft.com",
  "teams.live.com",
]);
const MAX_EXTERNAL_ID = 1000;
const MAX_LABEL = 1000;
const MAX_URL = 4000;
/** Longer text is accepted and cut to fit the Inbox, so a long message is not lost. */
const MAX_SNIPPET = 100_000;

function isSourceLink(value: string): boolean {
  const url = URL.canParse(value) ? new URL(value) : null;
  return Boolean(
    url && url.protocol === "https:" && SOURCE_LINK_HOSTS.has(url.hostname) && !url.port && !url.username && !url.password,
  );
}

/** Power Automate sends an empty string or null for a value it does not have. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === null || value === "" ? undefined : value), schema.optional());

const externalId = z.string().trim().min(1).max(MAX_EXTERNAL_ID);
const label = z.string().trim().max(MAX_LABEL);
const snippet = z.string().trim().max(MAX_SNIPPET);
const webLink = z.string().max(MAX_URL).refine(isSourceLink, "Use an https link to Outlook or Teams");

export const webhookPayloadSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("outlook_email"),
    externalId,
    subject: label.min(1),
    sender: optional(label),
    snippet: optional(snippet),
    webLink: optional(webLink),
  }),
  z.strictObject({
    type: z.literal("teams_message"),
    externalId,
    sender: optional(label),
    channel: optional(label),
    snippet: snippet.min(1),
    webLink: optional(webLink),
  }),
]);
export type WebhookPayload = z.infer<typeof webhookPayloadSchema>;

/** Refuses a request that does not carry the current webhook secret. */
export async function assertWebhookToken(authorization: string | null) {
  if (!authorization?.match(/^Bearer\s+\S/i)) throw new NotLoggedInError();
  const secret = await getWebhookSecret();
  if (!secret) throw new InvalidInputError("No webhook secret has been generated yet", "webhookNotConfigured");
  if (!hasBearer(authorization, secret)) throw new NotLoggedInError();
}

/** The first line becomes the title when the item is turned into a task or note. */
function formatContent(payload: WebhookPayload): string {
  const blocks =
    payload.type === "outlook_email"
      ? [[payload.subject, payload.sender], [payload.snippet]]
      : [[payload.snippet], [[payload.sender, payload.channel].filter(Boolean).join(" · ")]];
  const content = blocks
    .map((lines) => lines.filter(Boolean).join("\n"))
    .filter(Boolean)
    .join("\n\n");
  if (content.length <= MAX_INBOX_CONTENT) return content;
  // Cutting between the two halves of an emoji would leave a broken character.
  return content.slice(0, MAX_INBOX_CONTENT).replace(/[\uD800-\uDBFF]$/, "");
}

/** Adds the email or message to the Inbox once, however often it is delivered. */
export async function captureWebhookItem(payload: WebhookPayload) {
  const db = await getOwnerDb();
  const [provider, externalType] =
    payload.type === "outlook_email" ? (["outlook", "email"] as const) : (["teams", "message"] as const);
  const inboxId = crypto.randomUUID();
  const now = new Date().toISOString();
  const sameSource = sql`provider = ${provider} AND externalType = ${externalType} AND externalId = ${payload.externalId}`;

  // One transaction, so two deliveries at the same moment cannot both add the item.
  const [, , links] = await db.batch([
    db.run(sql`
      INSERT INTO ${inboxItems} (id, tenantId, content, source, processed, createdAt)
      SELECT ${inboxId}, ${OWNER_TENANT}, ${formatContent(payload)}, 'text', 0, ${now}
      WHERE NOT EXISTS (SELECT 1 FROM ${externalLinks} WHERE ${sameSource})
    `),
    db.run(sql`
      INSERT INTO ${externalLinks} (id, provider, externalType, externalId, externalUrl, externalState, inboxItemId, lastSyncedAt)
      SELECT ${crypto.randomUUID()}, ${provider}, ${externalType}, ${payload.externalId}, ${payload.webLink ?? null}, '', ${inboxId}, ${now}
      WHERE EXISTS (SELECT 1 FROM ${inboxItems} WHERE id = ${inboxId})
    `),
    db.all<{ inboxItemId: string | null }>(sql`SELECT inboxItemId FROM ${externalLinks} WHERE ${sameSource}`),
  ]);
  const inboxItemId = links[0]?.inboxItemId ?? null;
  return { status: inboxItemId === inboxId ? ("created" as const) : ("duplicate" as const), inboxItemId };
}
