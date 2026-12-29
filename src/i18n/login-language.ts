import { LANGUAGES, type Language } from "./languages";

/** The language picked on the login page. It never changes the owner's saved language. */
export const LOGIN_LANGUAGE_COOKIE = "lifeos_login_lang";
const COOKIE_SECONDS = 365 * 24 * 60 * 60;

type CookieReader = { get(name: string): { value: string } | undefined };

/** The visitor's choice, or undefined when there is none or the cookie holds something else. */
export function loginLanguageFrom(store: CookieReader): Language | undefined {
  const value = store.get(LOGIN_LANGUAGE_COOKIE)?.value;
  return LANGUAGES.find((language) => language === value);
}

/** A `document.cookie` value. */
export const loginLanguageCookie = (language: Language) =>
  `${LOGIN_LANGUAGE_COOKIE}=${language}; Path=/; Max-Age=${COOKIE_SECONDS}; SameSite=Lax`;
