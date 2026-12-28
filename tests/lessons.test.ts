import { describe, expect, it } from "vitest";
import { blocksToMarkdown, markdownToBlocks } from "@/components/notes/blocks";
import { lessonLink, lessonSlugIn } from "@/lib/lesson";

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
