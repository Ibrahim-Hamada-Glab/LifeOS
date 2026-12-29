import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const MIN_TEXT_CONTRAST = 4.5; // WCAG 2.2 AA
const css = readFileSync("src/app/globals.css", "utf8");

function themeColor(name: string): string {
  const value = css.match(new RegExp(`--color-${name}: (#[0-9a-f]{6});`))?.[1];
  if (!value) throw new Error(`--color-${name} is not a hex color in globals.css`);
  return value;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const contrast = (a: string, b: string) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};

/** The value of a variable inside the first block that starts with the selector. */
function blockColor(selector: string, name: string): string {
  const block = css.slice(css.indexOf(`${selector} {`)).split("}")[0];
  const value = block.match(new RegExp(`--${name}: (#[0-9a-f]{6});`))?.[1];
  if (!value) throw new Error(`--${name} is not a hex color in ${selector}`);
  return value;
}

const AREAS = ["tasks", "notes", "lessons", "habits", "journal"];

test.each(["accent", "accent-hover"])("button text is readable on %s", (name) => {
  expect(contrast(themeColor("on-accent"), themeColor(name))).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
});

test.each([":root", ':root[data-theme="dark"]'])("text is readable on both backgrounds in %s", (theme) => {
  for (const text of ["fg", "muted", "accent-fg"]) {
    for (const background of ["bg", "surface"]) {
      expect(contrast(blockColor(theme, text), blockColor(theme, background))).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    }
  }
  expect(contrast(blockColor(theme, "fg"), blockColor(theme, "ground"))).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
});

test.each(AREAS)("the %s tab and its page are readable", (area) => {
  const tab = blockColor(`[data-area="${area}"]`, "area");
  const page = blockColor(`[data-area="${area}"]`, "page");
  const ink = blockColor(".sheet", "fg");
  expect(contrast(ink, tab)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
  for (const text of [ink, blockColor(":root", "muted"), blockColor(":root", "accent-fg")]) {
    expect(contrast(text, page)).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
  }
  // On the dark theme the open tab and the headings take the area's color.
  expect(contrast(tab, blockColor(':root[data-theme="dark"] .sheet', "bg"))).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
});

test("text is readable on the dark sheet and its panels", () => {
  const dark = ':root[data-theme="dark"]';
  for (const background of ["bg", "surface"]) {
    for (const text of ["fg", "muted", "accent-fg"]) {
      expect(contrast(blockColor(dark, text), blockColor(`${dark} .sheet`, background))).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    }
  }
});
