import { expect, test } from "vitest";
import { dayEndsAt, toLocalDate } from "@/lib/date";

const lastMomentOf = (isoDate: string) => toLocalDate(new Date(dayEndsAt(isoDate) - 1));
const firstMomentAfter = (isoDate: string) => toLocalDate(new Date(dayEndsAt(isoDate)));

test("a day ends exactly when the next local day starts", () => {
  expect(lastMomentOf("2026-12-25")).toBe("2026-12-25");
  expect(firstMomentAfter("2026-12-25")).toBe("2026-12-26");
});

test("a day at the end of a month or year ends on the first of the next", () => {
  expect(firstMomentAfter("2026-02-28")).toBe("2026-03-01");
  expect(firstMomentAfter("2026-12-31")).toBe("2027-01-01");
});
