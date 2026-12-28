import { handle } from "@/lib/api";
import { LESSON_CSP, lessonPath } from "@/lib/lesson";
import { getLesson } from "@/services/lessons";

/** Browsers set this header themselves, and a page's script cannot change it. */
const isIframe = (request: Request) => request.headers.get("sec-fetch-dest") === "iframe";

/**
 * Returns a lesson's own HTML, as it was stored, for the iframe on the lesson page. Opened in a tab,
 * a lesson could send that tab to another website, so everything but an iframe goes to the lesson page.
 */
export const GET = handle<{ slug: string }>(async (request, { slug }) => {
  const { html } = await getLesson(slug);
  if (!isIframe(request)) return new Response(null, { status: 307, headers: { Location: lessonPath(slug) } });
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
