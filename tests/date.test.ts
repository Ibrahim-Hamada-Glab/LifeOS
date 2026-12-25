import { expect, test } from "vitest";
import { addMonths, dayEndsAt, dayStartsAt, localDayRangeUtc, nextRecurrenceDate, toLocalDate } from "@/lib/date";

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

test("addMonths clamps month-end dates to the target month's last day", () => {
  expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
  expect(addMonths("2024-01-31", 1)).toBe("2024-02-29");
  expect(addMonths("2026-08-31", 1)).toBe("2026-09-30");
  expect(addMonths("2026-12-15", 1)).toBe("2027-01-15");
  expect(addMonths("2026-01-31", 2)).toBe("2026-03-31");
});

test("nextRecurrenceDate advances by rule and interval, falling back to today when undated", () => {
  expect(nextRecurrenceDate("daily", 1, "2026-03-01")).toBe("2026-03-02");
  expect(nextRecurrenceDate("daily", 3, "2026-03-01")).toBe("2026-03-04");
  expect(nextRecurrenceDate("weekly", 1, "2026-03-01")).toBe("2026-03-08");
  expect(nextRecurrenceDate("weekly", 2, "2026-03-01")).toBe("2026-03-15");
  expect(nextRecurrenceDate("monthly", 1, "2026-01-31")).toBe("2026-02-28");
  expect(nextRecurrenceDate("daily", 1, null, "2026-05-10")).toBe("2026-05-11");
  expect(nextRecurrenceDate("weekly", 1, null, "2026-05-10")).toBe("2026-05-17");
  expect(nextRecurrenceDate("monthly", 1, null, "2026-05-10")).toBe("2026-06-10");
});

test("localDayRangeUtc covers exactly [dayStartsAt, dayEndsAt)", () => {
  const { startIso, endIso } = localDayRangeUtc("2026-06-15");
  expect(Date.parse(startIso)).toBe(dayStartsAt("2026-06-15"));
  expect(Date.parse(endIso)).toBe(dayEndsAt("2026-06-15"));
  expect(toLocalDate(new Date(Date.parse(startIso)))).toBe("2026-06-15");
  expect(toLocalDate(new Date(Date.parse(endIso) - 1))).toBe("2026-06-15");
});
