# Lessons

Interactive HTML lessons live in the database, open in a sandbox at `/lessons`, and are linked from notes.

## How it works

1. An AI agent calls the MCP tool `create_lesson` with a slug, a title and the HTML.
2. `/lessons` lists the lessons. `/lessons/<slug>` shows one in an iframe.
3. The iframe loads `/lessons/<slug>/raw`, the only address that returns the HTML, and only to an iframe.
4. A note links to a lesson with `[[lesson:<slug>]]`. Preview shows it as a link with the lesson's title.

## Decisions

**Lessons are stored in the database, not in the repository.** Adding one needs no commit or deploy, and its content is not public on GitHub. The cost is a table, four MCP tools, and lesson code that nobody reviews in git.

**A lesson never runs on the server.** Its HTML is stored as text and returned unchanged. It is not parsed, rendered or put into a LifeOS page.

**The sandbox is applied twice.** The iframe has `sandbox="allow-scripts allow-forms"`, never with `allow-same-origin`, so the lesson gets an origin of its own and cannot read LifeOS data or cookies. The raw address sends the same rule as a header. `allow-forms` lets client-side quiz `submit` handlers run while `form-action 'none'` still blocks network or navigation form submissions.

**The raw address only answers a same-origin iframe.** Opened in a tab, a lesson could send that tab to another website, such as a fake login page. The route checks `Sec-Fetch-Dest` (which scripts cannot change) and redirects non-iframe requests to `/lessons/<slug>` with `Cache-Control: private, no-store` and `Vary: Sec-Fetch-Dest, Sec-Fetch-Site`. Cross-site iframe requests (`Sec-Fetch-Site` other than `same-origin`) receive `403`. That page is already a full page, so there is no separate "open full page" link.

**Lessons cannot make requests or load files.** The header also sends `default-src 'none'`, `X-DNS-Prefetch-Control: off`, and a restrictive `Permissions-Policy`, allowing only inline scripts and styles, and `data:` images and fonts. Without a password the local API answers any request from this computer, so a lesson must not be able to call it. WebRTC is not covered, because browsers have no dependable rule for it. A lesson could use it to send out what it contains or what is typed into it, but not LifeOS data.

**A lesson cannot replace itself with another website or frame LifeOS inside itself.** A sandboxed page may still navigate its own frame. `src/proxy.ts` sends `Content-Security-Policy: frame-ancestors 'none'; frame-src 'self'` and `X-Frame-Options: DENY` on every LifeOS page (except `/lessons/<slug>/raw`), keeping frame navigation off external origins even after client-side navigation and preventing any page—including a sandboxed lesson—from framing LifeOS itself.

**Only the owner can open lessons.** `src/proxy.ts` refuses guests, and the service checks again, so an unusual URL that passes the first check still fails the second. The table has no tenant, like the AI chat tables.

**A slug never changes.** Links in notes depend on it. The title can change.

**The owner deletes lessons, agents cannot.** No MCP tool deletes anything in LifeOS. Lessons can be deleted from `/lessons` as well as `/lessons/<slug>`, so a broken or hanging lesson can always be removed without opening its iframe.

**Backups stay atomic, and are compressed to fit upload limits.** `GET /api/backup` streams its JSON response, and when a backup file exceeds 1 MB, Settings gzip-compresses the upload (`Content-Encoding: gzip`) so large HTML lesson libraries still restore in one atomic `POST /api/backup` transaction with full schema-version migration support. A compressed upload can still be too large: Vercel accepts 4.5 MB, and Next.js 10 MB when LifeOS runs locally. Uncompressed, the limit is 50 MB. Text compresses well, but embedded images hardly do. LifeOS then says that the file is too large, and changes nothing.

## Rejected

- **A lesson block inside the note.** It left about 200px for the lesson on a phone, and it would restart when switching between edit and preview.
- **HTML files in `public/lessons/`.** Less code, but each lesson needs a deploy and is public in the repository.

## Using a lesson

Never type a password or private information into a lesson. Its code was not reviewed.

## Writing a lesson

- One HTML file of up to 500,000 characters, with its scripts and styles inline.
- No CDN files, web fonts, `fetch`, `localStorage`, cookies, or popups. A form needs a submit handler that calls `preventDefault()`.
- No page reloads. The raw address refuses a reload that the lesson starts itself, which leaves the frame blank.
- Bring its own dark colors with `prefers-color-scheme`, a layout that works at 320px, and `dir="rtl"` for Arabic.

### Answers that match LifeOS

A correct choice fills from the bottom. A wrong one gets a thicker outline and stays readable. Never shake, flash or use color alone: say the result in words as well.

```html
<style>
  .answer {
    display: block; width: 100%; min-height: 56px; padding: 12px 20px; margin: 0 0 10px;
    font: 500 17px/1.35 system-ui, sans-serif; text-align: start; cursor: pointer;
    color: #00261d; background: linear-gradient(#00261d, #00261d) bottom / 100% 0 no-repeat #8fe0b0;
    background-origin: border-box; border: 3px solid #00261d; border-end-start-radius: 20px;
    transition: background-size 220ms cubic-bezier(0.3, 0, 0.1, 1), color 220ms;
  }
  .answer.right { background-size: 100% 100%; color: #8fe0b0; }
  .answer.wrong { outline: 3px solid #00261d; outline-offset: -6px; }
  @media (prefers-reduced-motion: reduce) { .answer { transition: none; } }
</style>
<button class="answer" type="button">They mean the same thing</button>
<button class="answer" type="button" data-correct>They appear in similar sentences</button>
<p role="status" id="result"></p>
<script>
  const answers = [...document.querySelectorAll(".answer")];
  for (const answer of answers) {
    answer.addEventListener("click", () => {
      const right = "correct" in answer.dataset;
      for (const other of answers) other.classList.remove("right", "wrong");
      answer.classList.add(right ? "right" : "wrong");
      document.getElementById("result").textContent = right ? "Right." : "Not this one. Try another.";
    });
  }
</script>
```
