import { handle } from "@/lib/api";
import { LESSON_CSP, lessonPath } from "@/lib/lesson";
import { NotFoundError } from "@/services/errors";
import { findLessonSummary, getLesson } from "@/services/lessons";

/** Browsers set this header themselves, and a page's script cannot change it. */
const isIframe = (request: Request) => request.headers.get("sec-fetch-dest") === "iframe";

/**
 * Returns a lesson's own HTML, as it was stored, for the iframe on the lesson page. Opened in a tab,
 * a lesson could send that tab to another website, so everything but an iframe goes to the lesson page.
 */
export const GET = handle<{ slug: string }>(async (request, { slug }) => {
  if (!isIframe(request)) {
    if (!(await findLessonSummary(slug))) throw new NotFoundError("Lesson");
    return new Response(null, { status: 307, headers: { Location: lessonPath(slug) } });
  }
  const { html } = await getLesson(slug);
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": LESSON_CSP,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "private, no-store",
    },
  });
});
