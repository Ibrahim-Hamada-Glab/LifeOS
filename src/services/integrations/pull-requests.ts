import { and, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { OWNER_TENANT, pullRequests, settings } from "@/db/schema";
import { MAX_TITLE } from "@/lib/limits";
import { InvalidInputError } from "@/services/errors";
import { getOwnerDb } from "@/services/scope";
import { requestAzure } from "./azure-devops";
import { ADO_KEYS, assertAzureOrgUrl, getAzureDevOpsConfig, type AzureDevOpsConfig } from "./config";

/** connectionData is not part of the stable 7.1 set on some Azure DevOps instances. */
const CONNECTION_DATA_API_VERSION = "7.1-preview";
const API_VERSION = "7.1";
const PAGE_SIZE = 100;
/** Caps paging so large projects cannot pull unbounded pull requests in one sync. */
export const MAX_PULL_REQUESTS = 200;
/** Rows per insert, well below SQLite's limit on bound values. */
const INSERT_CHUNK = 100;
const MAX_REPO_NAME = 200;
const MAX_AUTHOR_NAME = 120;

const connectionDataSchema = z.object({
  authenticatedUser: z.object({
    id: z.string().trim().min(1),
  }),
});

const reviewerSchema = z.object({
  id: z.string().trim().min(1),
  vote: z.number().optional(),
  isContainer: z.boolean().optional(),
});

const pullRequestItemSchema = z.object({
  pullRequestId: z.number().int().positive(),
  title: z.string().optional(),
  isDraft: z.boolean().optional(),
  creationDate: z.string().optional(),
  createdBy: z
    .object({
      id: z.string().optional(),
      displayName: z.string().optional(),
      uniqueName: z.string().optional(),
    })
    .optional(),
  repository: z.object({
    id: z.string().trim().min(1),
    name: z.string().trim().min(1),
    project: z.object({ name: z.string().optional() }).optional(),
  }),
  reviewers: z.array(reviewerSchema).optional(),
});

const pullRequestListSchema = z.object({
  value: z.array(pullRequestItemSchema),
});

type RawPullRequest = z.infer<typeof pullRequestItemSchema>;
type CachedPullRequestRow = {
  externalId: string;
  number: number;
  title: string;
  repository: string;
  author: string;
  url: string;
  createdAt: string;
  syncedAt: string;
};

type Db = Awaited<ReturnType<typeof getOwnerDb>>;

const upsertSetting = (db: Db, key: string, value: string) =>
  db
    .insert(settings)
    .values({ tenantId: OWNER_TENANT, key, value })
    .onConflictDoUpdate({ target: [settings.tenantId, settings.key], set: { value: sql`excluded.value` } });

const sameId = (a: string | undefined, b: string) => Boolean(a && a.trim().toLowerCase() === b.trim().toLowerCase());

function isWaitingOnMe(pr: RawPullRequest, userId: string): boolean {
  if (pr.isDraft) return false;
  if (sameId(pr.createdBy?.id, userId)) return false;
  const mine = pr.reviewers?.find((reviewer) => sameId(reviewer.id, userId) && !reviewer.isContainer);
  return mine !== undefined && mine.vote === 0;
}

/** The REST response's `url` field points at the API, not the browser page. */
function buildPullRequestUrl(orgUrl: string, project: string, repository: string, number: number): string {
  return `${orgUrl}/${encodeURIComponent(project)}/_git/${encodeURIComponent(repository)}/pullrequest/${number}`;
}

function normalizeDate(value: string | undefined, fallback: string): string {
  const ms = value ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : fallback;
}

function parseOrFail<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new InvalidInputError("Could not reach Azure DevOps", "adoFetchFailed");
  return parsed.data;
}

async function fetchUserId({ orgUrl, pat }: AzureDevOpsConfig): Promise<string> {
  const data = await requestAzure(
    `${orgUrl}/_apis/connectionData?api-version=${CONNECTION_DATA_API_VERSION}`,
    { pat, orgUrl },
  );
  return parseOrFail(connectionDataSchema, data).authenticatedUser.id;
}

async function fetchWaitingPullRequests(
  config: AzureDevOpsConfig,
  userId: string,
  syncedAt: string,
): Promise<CachedPullRequestRow[]> {
  const { orgUrl, organization } = assertAzureOrgUrl(config.orgUrl);
  const rowsByExternalId = new Map<string, CachedPullRequestRow>();
  let fetched = 0;

  for (let skip = 0; skip < MAX_PULL_REQUESTS; skip += PAGE_SIZE) {
    const params = new URLSearchParams({
      "searchCriteria.status": "active",
      "searchCriteria.reviewerId": userId,
      $top: String(PAGE_SIZE),
      $skip: String(skip),
      "api-version": API_VERSION,
    });
    const raw = await requestAzure(
      `${orgUrl}/${encodeURIComponent(config.project)}/_apis/git/pullrequests?${params}`,
      { pat: config.pat, orgUrl },
    );
    const page = parseOrFail(pullRequestListSchema, raw).value;
    const budget = MAX_PULL_REQUESTS - fetched;
    const slice = page.slice(0, budget);
    fetched += slice.length;

    for (const pr of slice) {
      if (!isWaitingOnMe(pr, userId)) continue;
      const repoName = pr.repository.name.trim().slice(0, MAX_REPO_NAME);
      const prProject = pr.repository.project?.name?.trim() || config.project;
      const externalId = `${organization}/${pr.repository.id}/${pr.pullRequestId}`;
      const author = (pr.createdBy?.displayName?.trim() || pr.createdBy?.uniqueName?.trim() || "").slice(
        0,
        MAX_AUTHOR_NAME,
      );
      rowsByExternalId.set(externalId, {
        externalId,
        number: pr.pullRequestId,
        title: pr.title?.trim().slice(0, MAX_TITLE).trim() || `#${pr.pullRequestId}`,
        repository: repoName,
        author,
        url: buildPullRequestUrl(orgUrl, prProject, repoName, pr.pullRequestId),
        createdAt: normalizeDate(pr.creationDate, syncedAt),
        syncedAt,
      });
    }

    if (page.length < PAGE_SIZE || fetched >= MAX_PULL_REQUESTS) break;
  }

  return [...rowsByExternalId.values()];
}

export type PullRequestSyncResult = {
  pullRequests: number | null;
  access: "ok" | "denied" | "error";
};

/**
 * Replaces the cached pull requests waiting on the owner's review in one transaction.
 * Access denial turns only this part off; temporary failures keep the previous cache.
 */
export async function syncPullRequests(): Promise<PullRequestSyncResult> {
  const db = await getOwnerDb();
  const { config } = await getAzureDevOpsConfig();
  if (!config) throw new InvalidInputError("Azure DevOps is not connected yet", "adoNotConfigured");

  const stored = await db
    .select()
    .from(settings)
    .where(and(eq(settings.tenantId, OWNER_TENANT), inArray(settings.key, [ADO_KEYS.userId, ADO_KEYS.prAccess])))
    .all();
  const map = new Map(stored.map((row) => [row.key, row.value]));
  if (map.get(ADO_KEYS.prAccess) === "denied") {
    return { pullRequests: 0, access: "denied" };
  }

  try {
    const userId = map.get(ADO_KEYS.userId) || (await fetchUserId(config));
    const syncedAt = new Date().toISOString();
    const rows = await fetchWaitingPullRequests(config, userId, syncedAt);
    const upserts = Array.from({ length: Math.ceil(rows.length / INSERT_CHUNK) }, (_, index) =>
      db
        .insert(pullRequests)
        .values(rows.slice(index * INSERT_CHUNK, (index + 1) * INSERT_CHUNK))
        .onConflictDoUpdate({
          target: pullRequests.externalId,
          set: {
            number: sql`excluded.number`,
            title: sql`excluded.title`,
            repository: sql`excluded.repository`,
            author: sql`excluded.author`,
            url: sql`excluded.url`,
            createdAt: sql`excluded.createdAt`,
            syncedAt: sql`excluded.syncedAt`,
          },
        }),
    );
    const externalIds = rows.map((row) => row.externalId);
    const prune =
      externalIds.length > 0
        ? db.delete(pullRequests).where(notInArray(pullRequests.externalId, externalIds))
        : db.delete(pullRequests);
    await db.batch([
      upsertSetting(db, ADO_KEYS.userId, userId),
      db.delete(settings).where(and(eq(settings.tenantId, OWNER_TENANT), eq(settings.key, ADO_KEYS.prAccess))),
      ...upserts,
      prune,
    ]);
    return { pullRequests: rows.length, access: "ok" };
  } catch (error) {
    if (error instanceof InvalidInputError && error.code === "adoAuthFailed") {
      await db.batch([
        db.delete(pullRequests),
        db.delete(settings).where(and(eq(settings.tenantId, OWNER_TENANT), eq(settings.key, ADO_KEYS.userId))),
        upsertSetting(db, ADO_KEYS.prAccess, "denied"),
      ]);
      return { pullRequests: 0, access: "denied" };
    }
    return { pullRequests: null, access: "error" };
  }
}

/** Pull requests waiting on the owner's review, newest first. */
export async function listPullRequests() {
  const db = await getOwnerDb();
  return db
    .select({
      id: pullRequests.id,
      number: pullRequests.number,
      title: pullRequests.title,
      repository: pullRequests.repository,
      author: pullRequests.author,
      url: pullRequests.url,
      createdAt: pullRequests.createdAt,
      syncedAt: pullRequests.syncedAt,
    })
    .from(pullRequests)
    .orderBy(desc(pullRequests.createdAt), desc(pullRequests.number))
    .all();
}
export type PullRequestView = Awaited<ReturnType<typeof listPullRequests>>[number];

/** Null when Azure DevOps is not connected, so screens can omit the section. */
export async function listConnectedPullRequests(): Promise<PullRequestView[] | null> {
  return (await getAzureDevOpsConfig()).config ? listPullRequests() : null;
}

/** Sync freshness of the Azure DevOps connection, or null when not connected. */
export async function getAdoSyncStatus(): Promise<{ lastSyncedAt: string | null } | null> {
  const { config, lastSyncedAt } = await getAzureDevOpsConfig();
  return config ? { lastSyncedAt } : null;
}
