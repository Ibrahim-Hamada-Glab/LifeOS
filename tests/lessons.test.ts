import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DELETE } from "@/app/api/lessons/[slug]/route";
import { GET as readRaw } from "@/app/lessons/[slug]/raw/route";
import { blocksToMarkdown, markdownToBlocks } from "@/components/notes/blocks";
import { getDb } from "@/db/client";
import { LESSON_LINK_PATTERN, lessonLink, lessonRawPath, lessonSlugIn } from "@/lib/lesson";
import { MAX_LESSON_CHARS } from "@/lib/limits";
import { areaOf, areaTabsFor, morePagesFor, navItemsFor } from "@/lib/nav";
import { runAsTenant } from "@/lib/tenant";
import { GuestNotAllowedError, InvalidInputError, NotFoundError } from "@/services/errors";
import {
  createLesson,
  createLessonSchema,
  deleteLesson,
  findLessonSummary,
  getLesson,
  listLessons,
  updateLesson,
  updateLessonSchema,
} from "@/services/lessons";

/** Stands in for the cookies of a real request, which only exist inside Next.js. Here nobody is logged in. */
vi.mock("next/headers.js", () => ({ cookies: async () => ({ get: () => undefined }) }));

beforeAll(() => {
  // Read when the first service call opens the database.
  process.env.LIFEOS_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "lifeos-lessons-")), "test.db");
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
  (await getDb()).$client.close();
});

describe("lesson links in notes", () => {
  it("reads the slug of a lesson link", () => {
    expect(lessonSlugIn("[[lesson:how-llms-read-text]]")).toBe("how-llms-read-text");
    expect(lessonSlugIn(lessonLink("intro-2"))).toBe("intro-2");
  });

  it("finds the same links inside a longer text", () => {
    const text = `See ${lessonLink("intro-2")}, [[lesson:Upper]] and ${lessonLink("a")}.`;
    expect(text.match(new RegExp(LESSON_LINK_PATTERN, "g"))).toEqual([lessonLink("intro-2"), lessonLink("a")]);
  });

  it.each([
    "[[lesson:https://evil.example/a]]",
    "[[lesson://evil.example]]",
    "[[lesson:../api/pages]]",
    "[[lesson:a/raw]]",
    "[[lesson:a?x=1]]",
    "[[lesson:a#b]]",
    "[[lesson:Upper]]",
    "[[lesson:-a]]",
    "[[lesson:a--b]]",
    "[[lesson:a b]]",
    "[[lesson: a]]",
    "[[lesson:]]",
    "[[Note title]]",
    "[lesson:a]",
    "x [[lesson:a]]",
    "[[lesson:a]]\n",
  ])("leaves %j as text", (text) => {
    expect(lessonSlugIn(text)).toBeNull();
  });

  it("keeps a note with lesson links unchanged", () => {
    const md = "# Tokens\n\n[[lesson:how-llms-read-text]]\n\n- see [[lesson:intro-2]] first\n\n| A |\n| --- |\n| [[lesson:intro-2]] |";
    expect(blocksToMarkdown(markdownToBlocks(md))).toBe(md);
  });
});

it("shows the lessons section to the owner only", () => {
  const sections = (isGuest: boolean) => navItemsFor(isGuest).map((item) => item.href);
  expect(sections(false)).toContain("/lessons");
  expect(sections(true)).toEqual(sections(false).filter((href) => href !== "/lessons"));
});

it("gives every page either a tab, a link in the top bar or the settings button", () => {
  for (const isGuest of [false, true]) {
    const reachable = [...areaTabsFor(isGuest), ...morePagesFor(isGuest)].map((item) => item.href);
    for (const { href } of navItemsFor(isGuest)) {
      if (href !== "/settings") expect(reachable).toContain(href);
    }
  }
  expect(areaTabsFor(true).map((tab) => tab.area)).not.toContain("lessons");
});

it("finds the area of a page", () => {
  expect(areaOf("/", null)).toBe("today");
  expect(areaOf("/habits", null)).toBe("habits");
  expect(areaOf("/habits", "journal")).toBe("journal");
  expect(areaOf("/lessons/tokens", null)).toBe("lessons");
  expect(areaOf("/calendar", null)).toBeNull();
});

describe("stored lessons", () => {
  it("creates, lists, updates and deletes a lesson", async () => {
    const created = await createLesson({ slug: "tokens", title: "Tokens", html: "<p>one</p>" });
    expect(created).toMatchObject({ slug: "tokens", title: "Tokens" });
    expect(created).not.toHaveProperty("html");
    await createLesson({ slug: "attention", title: "Attention", html: "<p>two</p>" });

    const list = await listLessons();
    expect(list.map((lesson) => lesson.slug)).toEqual(["attention", "tokens"]);
    expect(list[0]).not.toHaveProperty("html");
    expect((await listLessons({ limit: 1, offset: 1 })).map((lesson) => lesson.slug)).toEqual(["tokens"]);

    await updateLesson("tokens", { title: "Tokens 2" });
    expect(await getLesson("tokens")).toMatchObject({ title: "Tokens 2", html: "<p>one</p>" });
    await updateLesson("tokens", { html: "<p>new</p>" });
    expect(await getLesson("tokens")).toMatchObject({ title: "Tokens 2", html: "<p>new</p>" });

    await deleteLesson("tokens");
    await deleteLesson("attention");
    expect(await findLessonSummary("tokens")).toBeNull();
    for (const work of [getLesson("tokens"), updateLesson("tokens", { title: "x" }), deleteLesson("tokens")]) {
      await expect(work).rejects.toThrow(NotFoundError);
    }
  });

  it("refuses a slug that is already used", async () => {
    await createLesson({ slug: "twice", title: "First", html: "1" });
    await expect(createLesson({ slug: "twice", title: "Second", html: "2" })).rejects.toThrow(InvalidInputError);
    expect((await getLesson("twice")).title).toBe("First");
  });

  it("accepts only safe slugs, and HTML up to the limit", () => {
    const accepts = (input: object) =>
      createLessonSchema.safeParse({ slug: "a", title: "A", html: "x", ...input }).success;
    expect(accepts({})).toBe(true);
    for (const slug of ["", "A", "a b", "a/b", "../a", "a.html", "a?b", "a--b", "a-", "a\n", "a".repeat(101)]) {
      expect(accepts({ slug })).toBe(false);
    }
    expect(accepts({ html: "" })).toBe(false);
    expect(accepts({ html: "x".repeat(MAX_LESSON_CHARS) })).toBe(true);
    expect(accepts({ html: "x".repeat(MAX_LESSON_CHARS + 1) })).toBe(false);
    expect(updateLessonSchema.safeParse({}).success).toBe(false);
    expect(updateLessonSchema.safeParse({ slug: "b" }).success).toBe(false);
  });

  it("refuses guests", async () => {
    const works: (() => Promise<unknown>)[] = [
      () => listLessons(),
      () => getLesson("a"),
      () => findLessonSummary("a"),
      () => createLesson({ slug: "a", title: "A", html: "x" }),
      () => updateLesson("a", { title: "B" }),
      () => deleteLesson("a"),
    ];
    for (const work of works) await expect(runAsTenant("guest-1", work)).rejects.toThrow(GuestNotAllowedError);
  });
});

describe("the address of a lesson's HTML", () => {
  const HTML = "<!doctype html><title>\u0645\u0631\u062d\u0628\u0627</title><script>globalThis.lessonRan = true</script>\n";
  const raw = (slug: string, destination: string | null = "iframe", site: string | null = "same-origin") =>
    readRaw(
      new Request(`http://localhost${lessonRawPath(slug)}`, {
        headers: {
          ...(destination ? { "sec-fetch-dest": destination } : {}),
          ...(site ? { "sec-fetch-site": site } : {}),
        },
      }),
      { params: Promise.resolve({ slug }) },
    );
  const remove = (slug: string) =>
    DELETE(new Request(`http://localhost/api/lessons/${slug}`, { method: "DELETE" }), { params: Promise.resolve({ slug }) });

  beforeAll(() => createLesson({ slug: "raw", title: "Raw", html: HTML }));

  it("returns the HTML unchanged, without running it", async () => {
    const response = await raw("raw", "iframe", "same-origin");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(HTML);
    expect(globalThis).not.toHaveProperty("lessonRan");
  });

  it("sends a sandbox without the LifeOS origin or a network", async () => {
    const { headers } = await raw("raw");
    // Written out in full, so any change to the policy has to be made here as well.
    expect(headers.get("content-security-policy")).toBe(
      "sandbox allow-scripts allow-forms; frame-ancestors 'self'; default-src 'none'; script-src 'unsafe-inline'; " +
        "style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'",
    );
    expect(headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("x-dns-prefetch-control")).toBe("off");
    expect(headers.get("permissions-policy")).toBe(
      "camera=(), microphone=(), geolocation=(), display-capture=(), payment=(), usb=(), interest-cohort=()",
    );
    expect(headers.get("referrer-policy")).toBe("no-referrer");
    expect(headers.get("cache-control")).toBe("private, no-store");
    expect(headers.get("vary")).toBe("Sec-Fetch-Dest, Sec-Fetch-Site");
  });

  it.each(["cross-site", "same-site", "none", null])("refuses iframe requests with sec-fetch-site %s", async (site) => {
    const response = await raw("raw", "iframe", site);
    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toBe("Sec-Fetch-Dest, Sec-Fetch-Site");
    expect(await response.text()).toBe("");
    // Rejects before probing whether the slug exists.
    expect((await raw("nope", "iframe", site)).status).toBe(403);
  });

  it.each(["document", "empty", null])("sends %s requests to the LifeOS page instead", async (destination) => {
    const response = await raw("raw", destination);
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/lessons/raw");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toBe("Sec-Fetch-Dest, Sec-Fetch-Site");
    expect(await response.text()).toBe("");
  });

  it("answers 404 for an unknown lesson", async () => {
    expect((await raw("nope")).status).toBe(404);
    expect((await raw("nope", "document")).status).toBe(404);
    expect((await remove("nope")).status).toBe(404);
  });

  it("refuses guests and visitors who are not logged in, even without the proxy", async () => {
    expect((await runAsTenant("guest-1", () => raw("raw"))).status).toBe(403);
    expect((await runAsTenant("guest-1", () => remove("raw"))).status).toBe(403);
    vi.stubEnv("APP_PASSWORD", "correct horse");
    expect((await raw("raw")).status).toBe(401);
    expect((await remove("raw")).status).toBe(401);
  });

  it("deletes a lesson", async () => {
    await createLesson({ slug: "gone", title: "Gone", html: "x" });
    expect((await remove("gone")).status).toBe(204);
    expect((await raw("gone")).status).toBe(404);
  });
});
