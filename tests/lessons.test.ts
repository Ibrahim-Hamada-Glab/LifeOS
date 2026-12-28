import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { blocksToMarkdown, markdownToBlocks } from "@/components/notes/blocks";
import { getDb } from "@/db/client";
import { lessonLink, lessonSlugIn } from "@/lib/lesson";
import { MAX_LESSON_CHARS } from "@/lib/limits";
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

beforeAll(() => {
  // Read when the first service call opens the database.
  process.env.LIFEOS_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "lifeos-lessons-")), "test.db");
});
afterAll(async () => {
  (await getDb()).$client.close();
});

describe("lesson links in notes", () => {
  it("reads the slug of a lesson link", () => {
    expect(lessonSlugIn("[[lesson:how-llms-read-text]]")).toBe("how-llms-read-text");
    expect(lessonSlugIn(lessonLink("intro-2"))).toBe("intro-2");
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
