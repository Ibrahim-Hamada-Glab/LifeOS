const SLUG = "[a-z0-9]+(?:-[a-z0-9]+)*";

/** Lowercase words joined by single hyphens, so a slug is always one safe part of a URL. */
export const LESSON_SLUG_RE = new RegExp(`^${SLUG}$`);

const LINK_START = "[[lesson:";
const LINK_END = "]]";
const escapeForRegExp = (text: string) => text.replace(/[\\[\]]/g, "\\$&");

/** A link to a lesson inside a note: [[lesson:slug]]. For use in larger patterns, so it has no groups to capture. */
export const LESSON_LINK_PATTERN = `${escapeForRegExp(LINK_START)}${SLUG}${escapeForRegExp(LINK_END)}`;

export const lessonLink = (slug: string) => `${LINK_START}${slug}${LINK_END}`;

/** The slug when the whole text is one lesson link, else null. */
export function lessonSlugIn(text: string): string | null {
  if (!text.startsWith(LINK_START) || !text.endsWith(LINK_END)) return null;
  const slug = text.slice(LINK_START.length, -LINK_END.length);
  return LESSON_SLUG_RE.test(slug) ? slug : null;
}

export const lessonPath = (slug: string) => `/lessons/${slug}`;

/** The only address that returns a lesson's own HTML, and only to an iframe. */
export const lessonRawPath = (slug: string) => `${lessonPath(slug)}/raw`;

/** True for any /lessons/<segment>/raw path, which serves its own frame-ancestors policy. */
export const isLessonRawPath = (pathname: string) => /^\/lessons\/[^/]+\/raw$/.test(pathname);

/**
 * Shared by the iframe attribute and the raw route's CSP. Never add allow-same-origin: the lesson
 * could then use the LifeOS login and read everything. allow-forms lets client-side quiz submit
 * handlers run while form-action 'none' still blocks network or navigation submissions.
 */
export const LESSON_SANDBOX = "allow-scripts allow-forms";

export const LESSON_PERMISSIONS_POLICY =
  "camera=(), microphone=(), geolocation=(), display-capture=(), payment=(), usb=(), interest-cohort=()";

/**
 * Sent with a lesson's HTML. The sandbox gives it an origin of its own, so its script cannot use the LifeOS
 * login or read LifeOS data. The rest stops requests and files from other addresses. It does not stop WebRTC,
 * or a script that moves its own frame. The framing headers in src/proxy.ts keep LifeOS pages unframeable
 * and restrict frame navigation to LifeOS itself.
 */
export const LESSON_CSP = [
  `sandbox ${LESSON_SANDBOX}`,
  "frame-ancestors 'self'",
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data:",
  "font-src data:",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");
