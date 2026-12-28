import { handle } from "@/lib/api";
import { LESSON_CSP, LESSON_PERMISSIONS_POLICY, lessonPath } from "@/lib/lesson";
import { NotFoundError } from "@/services/errors";
import { findLessonSummary, getLesson } from "@/services/lessons";

const NO_STORE = "private, no-store";
const VARY = "Sec-Fetch-Dest, Sec-Fetch-Site";

/** Browsers set these headers themselves, and a page's script cannot change them. */
const isIframe = (request: Request) => request.headers.get("sec-fetch-dest") === "iframe";
const isCrossSite = (request: Request) => {
  const site = request.headers.get("sec-fetch-site");
  return Boolean(site) && site !== "same-origin";
};

/**
 * Returns a lesson's own HTML, as it was stored, for the iframe on the lesson page. Opened in a tab,
 * a lesson could send that tab to another website, so everything but an iframe goes to the lesson page.
 */
export const GET = handle<{ slug: string }>(async (request, { slug }) => {
  if (!isIframe(request)) {
    if (!(await findLessonSummary(slug))) throw new NotFoundError("Lesson");
    return new Response(null, {
      status: 307,
      headers: { Location: lessonPath(slug), "Cache-Control": NO_STORE, Vary: VARY },
    });
  }
  if (isCrossSite(request)) {
    return new Response(null, { status: 403, headers: { "Cache-Control": NO_STORE, Vary: VARY } });
  }
  const { html } = await getLesson(slug);
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": LESSON_CSP,
      "X-Content-Type-Options": "nosniff",
      "X-DNS-Prefetch-Control": "off",
      "Permissions-Policy": LESSON_PERMISSIONS_POLICY,
      "Referrer-Policy": "no-referrer",
      "Cache-Control": NO_STORE,
      Vary: VARY,
    },
  });
});
