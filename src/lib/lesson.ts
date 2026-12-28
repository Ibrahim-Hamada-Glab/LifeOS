const SLUG = "[a-z0-9]+(?:-[a-z0-9]+)*";

/** Lowercase words joined by single hyphens, so a slug is always one safe part of a URL. */
export const LESSON_SLUG_RE = new RegExp(`^${SLUG}$`);

/** A link to a lesson inside a note: [[lesson:slug]]. For use in larger patterns, so it has no groups to capture. */
export const LESSON_LINK_PATTERN = `\\[\\[lesson:${SLUG}\\]\\]`;

const LINK_START = "[[lesson:";
const LINK_END = "]]";

export const lessonLink = (slug: string) => `${LINK_START}${slug}${LINK_END}`;

/** The slug when the whole text is one lesson link, else null. */
export function lessonSlugIn(text: string): string | null {
  if (!text.startsWith(LINK_START) || !text.endsWith(LINK_END)) return null;
  const slug = text.slice(LINK_START.length, -LINK_END.length);
  return LESSON_SLUG_RE.test(slug) ? slug : null;
}

export const lessonPath = (slug: string) => `/lessons/${slug}`;

/** The only address that returns a lesson's own HTML. */
export const lessonRawPath = (slug: string) => `${lessonPath(slug)}/raw`;

/**
 * Sent with a lesson's HTML. The sandbox gives it an origin of its own, so its script cannot use the LifeOS
 * login or read LifeOS data, also when it is opened outside the iframe. The rest leaves it without a network.
 */
export const LESSON_CSP = [
  "sandbox allow-scripts",
  "frame-ancestors 'self'",
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "font-src data:",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");
