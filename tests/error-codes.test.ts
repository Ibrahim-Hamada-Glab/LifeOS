import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import ar from "@/i18n/ar";
import { createI18n } from "@/i18n/create-i18n";
import en from "@/i18n/en";
import { errorText } from "@/i18n/error-text";
import { ApiError } from "@/lib/client-api";
import {
  GuestEndedError,
  GuestLimitError,
  GuestNotAllowedError,
  NotFoundError,
  NotLoggedInError,
} from "@/services/errors";

function collectErrorCodesFromSource(): Set<string> {
  const codes = new Set<string>();
  const files = readdirSync("src", { recursive: true, encoding: "utf8" }).filter(
    (file) => /(?<!\.test)\.tsx?$/.test(file) && !file.replaceAll("\\", "/").startsWith("i18n/"),
  );

  const patterns = [
    /readonly\s+code(?:\s*:\s*ErrorCode)?\s*=\s*"([^"]+)"/g,
    /new\s+InvalidInputError\([^;]*?,\s*"([^"]+)"/g,
    /new\s+ApiError\([^;)]*?,\s*\d+\s*,\s*"([^"]+)"/g,
    /\bfail\(\s*\d+\s*,\s*(?:"[^"]*"|'[^']*'|`[^`]*`)\s*,\s*"([^"]+)"/g,
    /Response\.json\(\s*\{[^;]*?\bcode:\s*"([^"]+)"/g,
  ];

  for (const file of files) {
    const content = readFileSync(path.join("src", file), "utf8");
    for (const pattern of patterns) {
      for (const match of content.matchAll(pattern)) {
        codes.add(match[1]);
      }
    }
  }

  return codes;
}

describe("errorText", () => {
  const enI18n = createI18n("en", en);
  const arI18n = createI18n("ar", ar);

  it("translates known error codes and parameters even from another default namespace", () => {
    const enTasksT = enI18n.getFixedT("en", "tasks");
    const arTasksT = arI18n.getFixedT("ar", "tasks");

    expect(errorText(enTasksT, new ApiError("Server text", 404, "notFound"), "Fallback")).toBe(en.errors.notFound);
    expect(errorText(arTasksT, new ApiError("Server text", 404, "notFound"), "بديل")).toBe(ar.errors.notFound);

    expect(
      errorText(enTasksT, new ApiError("Guest users can add up to 25 of these", 400, "guestRowLimit", { max: 25 }), "Fallback"),
    ).toBe("Guest users can add up to 25 of these");
    expect(
      errorText(arTasksT, new ApiError("Guest users can add up to 25 of these", 400, "guestRowLimit", { max: 25 }), "بديل"),
    ).toBe("يمكن للزوار إضافة ما يصل إلى 25 من هذا النوع");
  });

  it("shows the API error message for unknown codes", () => {
    expect(errorText(arI18n.t, new ApiError("Provider rate limit reached", 429, "unknownServerCode"), "بديل")).toBe(
      "Provider rate limit reached",
    );
  });

  it("shows the API error message when no code is provided", () => {
    expect(errorText(arI18n.t, new ApiError("Validation failed on field title", 400), "بديل")).toBe(
      "Validation failed on field title",
    );
  });

  it("returns the fallback for non-API errors", () => {
    expect(errorText(arI18n.t, new TypeError("Failed to fetch"), "تعذّر الحفظ")).toBe("تعذّر الحفظ");
    expect(errorText(enI18n.t, new Error("Internal failure"), "Could not save")).toBe("Could not save");
    expect(errorText(enI18n.t, "unexpected", "Could not save")).toBe("Could not save");
  });
});

describe("error code coverage", () => {
  it("defines every error code used in src in both en and ar errors namespaces", () => {
    const usedCodes = collectErrorCodesFromSource();
    const classCodes = [
      new NotFoundError("Task").code,
      new NotLoggedInError().code,
      new GuestEndedError().code,
      new GuestNotAllowedError().code,
      new GuestLimitError().code,
    ];
    for (const code of classCodes) usedCodes.add(code);

    expect(usedCodes.size).toBeGreaterThan(0);

    const enCodes = new Set(Object.keys(en.errors));
    const arCodes = new Set(Object.keys(ar.errors));

    for (const code of usedCodes) {
      expect(enCodes.has(code), `missing en.errors.${code}`).toBe(true);
      expect(arCodes.has(code), `missing ar.errors.${code}`).toBe(true);
    }
  });
});
