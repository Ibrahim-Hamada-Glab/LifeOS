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

test.each(["accent", "accent-hover"])("white button text is readable on %s", (name) => {
  const contrast = 1.05 / (luminance(themeColor(name)) + 0.05);
  expect(contrast).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
});
