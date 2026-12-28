import { createInstance, type i18n } from "i18next";
import { DEFAULT_LANGUAGE, type Language } from "./languages";

export const NAMESPACES = [
  "common",
  "shell",
  "dashboard",
  "tasks",
  "notes",
  "calendar",
  "habits",
  "projects",
  "chat",
  "settings",
  "login",
  "errors",
  "focus",
  "inbox",
  "insights",
  "lessons",
] as const;

export type Namespace = (typeof NAMESPACES)[number];
export type Resources = Record<Namespace, Record<string, unknown>>;

export function createI18n(language: Language, resources: Resources): i18n {
  const instance = createInstance();
  void instance.init({
    lng: language,
    fallbackLng: DEFAULT_LANGUAGE,
    ns: NAMESPACES,
    defaultNS: "common",
    resources: { [language]: resources },
    interpolation: { escapeValue: false },
    react: { useSuspense: false },
    initAsync: false,
  });
  return instance;
}
