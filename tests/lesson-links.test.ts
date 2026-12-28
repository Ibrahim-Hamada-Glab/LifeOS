import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import NotesPage from "@/app/notes/page";
import { renderInlineMarkdown } from "@/components/notes/block-editor";
import en from "@/i18n/en";
import { I18nProvider } from "@/i18n/provider";
import { runAsTenant } from "@/lib/tenant";
import { createGuest } from "@/services/guests";
import { createLesson } from "@/services/lessons";

/** Stands in for the cookies of a real request, which only exist inside Next.js. Here nobody is logged in. */
vi.mock("next/headers.js", () => ({ cookies: async () => ({ get: () => undefined }) }));

/** The preview of one line of a note, as HTML. */
const preview = (text: string, lessonTitles: Record<string, string> = {}) =>
  renderToStaticMarkup(
    createElement(I18nProvider, {
      language: "en",
      resources: en,
      children: createElement(Fragment, null, ...renderInlineMarkdown(text, lessonTitles)),
    }),
  );

describe("lesson links in a note's preview", () => {
  it("links to the lesson by its title", () => {
    const html = preview("Open [[lesson:how-llms]] now", { "how-llms": "How <LLMs> read" });
    expect(html).toMatch(/^Open <a [^>]*href="\/lessons\/how-llms"[^>]*><bdi>How &lt;LLMs&gt; read<\/bdi><\/a> now$/);
  });

  // "constructor" is also a built-in name on every object, so a plain lookup would find something.
  it.each(["nope", "constructor"])("says that the lesson %s is missing", (slug) => {
    const html = preview(`[[lesson:${slug}]]`);
    expect(html).toContain(`Missing lesson: ${slug}`);
    expect(html).not.toContain("<a ");
  });

  it("keeps the other inline formats as they were", () => {
    expect(preview("[[Other]]")).toBe("[[Other]]");
    expect(preview("**bold** *italic* `code`")).toMatch(/<strong.*>bold<\/strong> <em.*>italic<\/em> <code.*>code<\/code>/);
    expect(preview("[site](https://example.com)")).toMatch(/<a href="https:\/\/example\.com"[^>]*>site<\/a>/);
  });
});

describe("lesson titles on the notes page", () => {
  beforeAll(async () => {
    // Read when the first service call opens the database.
    process.env.LIFEOS_DB_PATH = path.join(mkdtempSync(path.join(tmpdir(), "lifeos-lesson-links-")), "test.db");
    await createLesson({ slug: "how-llms", title: "How LLMs read", html: "x" });
  });

  const titles = async () => (await NotesPage({ searchParams: Promise.resolve({}) })).props.lessonTitles;

  it("gives them to the owner, and none to guests", async () => {
    expect(await titles()).toEqual({ "how-llms": "How LLMs read" });
    expect(await runAsTenant(await createGuest(null), titles)).toEqual({});
  });
});
