export const LANGUAGES = ["en", "ar"] as const;

export type Language = (typeof LANGUAGES)[number];

export const DEFAULT_LANGUAGE: Language = "en";

export const otherLanguage = (language: Language): Language => (language === "en" ? "ar" : "en");

export function directionOf(language: Language): "ltr" | "rtl" {
  return language === "ar" ? "rtl" : "ltr";
}

export function localeOf(language: Language): string {
  return language === "ar" ? "ar-u-nu-latn" : "en-US";
}

export const LANGUAGE_NAMES: Record<Language, string> = {
  en: "English",
  ar: "العربية",
};
