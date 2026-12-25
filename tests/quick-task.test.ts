import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { defaultDueDate } from "@/components/shell/quick-task";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 25, 23, 30));
});
afterEach(() => vi.useRealTimers());

test("a quick task opened from the dashboard is due today", () => {
  expect(defaultDueDate("/")).toBe("2026-12-25");
});

test("a quick task opened elsewhere has no due date", () => {
  expect(defaultDueDate("/tasks")).toBe("");
  expect(defaultDueDate("/projects")).toBe("");
});
