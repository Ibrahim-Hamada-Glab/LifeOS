import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { QuickAddDialog } from "@/components/shell/quick-add-dialog";
import en from "@/i18n/en";
import { I18nProvider } from "@/i18n/provider";

const shell = vi.hoisted(() => ({ notify: () => {}, quickTaskDueDate: "" }));
vi.mock("@/components/shell/shell-context", () => ({ useShell: () => shell }));

function dueDateInput(): string {
  const html = renderToStaticMarkup(
    createElement(I18nProvider, {
      language: "en",
      resources: en,
      children: createElement(QuickAddDialog, { kind: "task", onClose: () => {} }),
    }),
  );
  return html.match(/<input[^>]*name="dueDate"[^>]*>/)?.[0] ?? "";
}

// The browser is already on the 26th while the page still shows the 25th.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 26, 0, 30));
});
afterEach(() => vi.useRealTimers());

test("a quick task starts with the page's day, not the browser's", () => {
  shell.quickTaskDueDate = "2026-12-25";
  expect(dueDateInput()).toContain('value="2026-12-25"');
});

test("a quick task has no due date when the page sets none", () => {
  shell.quickTaskDueDate = "";
  expect(dueDateInput()).toContain('value=""');
});
