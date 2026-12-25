import { describe, expect, it } from "vitest";
import ar from "@/i18n/ar";
import { createI18n, NAMESPACES } from "@/i18n/create-i18n";
import en from "@/i18n/en";
import { formatDate, formatShortIsoDate } from "@/i18n/format";
import { directionOf } from "@/i18n/languages";

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;
const EN_PLURAL_FORMS = ["one", "other"];
const AR_PLURAL_FORMS = ["few", "many", "one", "other", "two", "zero"];
const OPTIONAL_COUNT_AR_FORMS = new Set(["zero", "one", "two"]);

function flattenStrings(obj: unknown, prefix = "", out = new Map<string, string>()): Map<string, string> {
  if (typeof obj === "string") {
    out.set(prefix, obj);
    return out;
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    throw new Error(`Unexpected translation value at "${prefix}"`);
  }
  for (const [key, value] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${key}` : key;
    flattenStrings(value, next, out);
  }
  return out;
}

function groupByBaseKey(entries: Map<string, string>): Map<string, Map<string, string>> {
  const groups = new Map<string, Map<string, string>>();
  for (const [key, value] of entries) {
    const match = key.match(PLURAL_SUFFIX);
    const base = match ? key.slice(0, -match[0].length) : key;
    const form = match ? match[1] : "";
    let group = groups.get(base);
    if (!group) {
      group = new Map<string, string>();
      groups.set(base, group);
    }
    group.set(form, value);
  }
  return groups;
}

function extractVariables(value: string): string[] {
  const vars = new Set<string>();
  for (const match of value.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)) {
    vars.add(match[1]);
  }
  return [...vars].sort();
}

describe("i18n resource parity", () => {
  it("keeps identical namespaces between en, ar, and NAMESPACES", () => {
    const expected = [...NAMESPACES].sort();
    expect(Object.keys(en).sort()).toEqual(expected);
    expect(Object.keys(ar).sort()).toEqual(expected);
  });

  it("matches keys, plural forms, variables, and non-empty values across every namespace", () => {
    for (const ns of NAMESPACES) {
      const enFlat = flattenStrings(en[ns]);
      const arFlat = flattenStrings(ar[ns]);

      for (const [key, value] of enFlat) {
        expect(value.trim(), `en.${ns}.${key} must not be empty`).not.toBe("");
      }
      for (const [key, value] of arFlat) {
        expect(value.trim(), `ar.${ns}.${key} must not be empty`).not.toBe("");
      }

      const enGroups = groupByBaseKey(enFlat);
      const arGroups = groupByBaseKey(arFlat);

      expect([...enGroups.keys()].sort(), `base keys in ${ns}`).toEqual([...arGroups.keys()].sort());

      for (const [base, enForms] of enGroups) {
        const arForms = arGroups.get(base)!;
        const isPlural = !enForms.has("") || !arForms.has("");

        if (!isPlural) {
          expect([...enForms.keys()], `non-plural en.${ns}.${base}`).toEqual([""]);
          expect([...arForms.keys()], `non-plural ar.${ns}.${base}`).toEqual([""]);
          expect(extractVariables(arForms.get("")!), `variables in ${ns}.${base}`).toEqual(
            extractVariables(enForms.get("")!),
          );
          continue;
        }

        expect([...enForms.keys()].sort(), `en plural forms for ${ns}.${base}`).toEqual(EN_PLURAL_FORMS);
        expect([...arForms.keys()].sort(), `ar plural forms for ${ns}.${base}`).toEqual(AR_PLURAL_FORMS);

        const expectedVars = extractVariables(enForms.get("other")!);
        expect(extractVariables(enForms.get("one")!), `variables in en.${ns}.${base}_one`).toEqual(expectedVars);

        for (const [form, value] of arForms) {
          const actualVars = extractVariables(value);
          if (OPTIONAL_COUNT_AR_FORMS.has(form) && expectedVars.includes("count") && !actualVars.includes("count")) {
            expect(actualVars, `variables in ar.${ns}.${base}_${form}`).toEqual(
              expectedVars.filter((v) => v !== "count"),
            );
          } else {
            expect(actualVars, `variables in ar.${ns}.${base}_${form}`).toEqual(expectedVars);
          }
        }
      }
    }
  });
});

describe("i18n runtime behavior", () => {
  it("resolves Arabic plurals for 0, 1, 2, 3, 11, and 100", () => {
    const arI18n = createI18n("ar", ar);
    expect(arI18n.t("dashboard:streakDays", { count: 0 })).toBe(ar.dashboard.streakDays_zero);
    expect(arI18n.t("dashboard:streakDays", { count: 1 })).toBe(ar.dashboard.streakDays_one);
    expect(arI18n.t("dashboard:streakDays", { count: 2 })).toBe(ar.dashboard.streakDays_two);
    expect(arI18n.t("dashboard:streakDays", { count: 3 })).toBe("3 أيام");
    expect(arI18n.t("dashboard:streakDays", { count: 11 })).toBe("11 يومًا");
    expect(arI18n.t("dashboard:streakDays", { count: 100 })).toBe("100 يوم");
  });

  it("returns the layout direction for each language", () => {
    expect(directionOf("en")).toBe("ltr");
    expect(directionOf("ar")).toBe("rtl");
  });

  it("formats Arabic dates with Western digits only", () => {
    const sample = new Date(2026, 3, 15, 14, 5, 0);
    const full = formatDate("ar", sample, {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
    const short = formatShortIsoDate("ar", "2026-04-15");

    for (const formatted of [full, short]) {
      expect(formatted).toMatch(/[0-9]/);
      expect(formatted).not.toMatch(/[\u0660-\u0669\u06F0-\u06F9]/);
    }
  });

  it("isolates separate createI18n instances in different languages", () => {
    const enI18n = createI18n("en", en);
    const arI18n = createI18n("ar", ar);

    expect(enI18n.language).toBe("en");
    expect(arI18n.language).toBe("ar");
    expect(enI18n.t("shell:nav.dashboard")).toBe(en.shell.nav.dashboard);
    expect(arI18n.t("shell:nav.dashboard")).toBe(ar.shell.nav.dashboard);
    expect(enI18n.t("common:actions.save")).toBe(en.common.actions.save);
    expect(arI18n.t("common:actions.save")).toBe(ar.common.actions.save);
  });
});
