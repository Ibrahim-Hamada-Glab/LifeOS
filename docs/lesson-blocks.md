# Lessons

Interactive HTML lessons live in the database, open in a sandbox at `/lessons`, and are linked from notes.

## How it works

1. An AI agent calls the MCP tool `create_lesson` with a slug, a title and the HTML.
2. `/lessons` lists the lessons. `/lessons/<slug>` shows one in an iframe.
3. The iframe loads `/lessons/<slug>/raw`, the only address that returns the HTML.
4. A note links to a lesson with `[[lesson:<slug>]]`. Preview shows it as a link with the lesson's title.

## Decisions

**Lessons are stored in the database, not in the repository.** Adding one needs no commit or deploy, and its content is not public on GitHub. The cost is a table, four MCP tools, and lesson code that nobody reviews in git.

**A lesson never runs on the server.** Its HTML is stored as text and returned unchanged. It is not parsed, rendered or put into a LifeOS page.

**The sandbox is applied twice.** The iframe has `sandbox="allow-scripts"`, never with `allow-same-origin`, so the lesson gets an origin of its own and cannot read LifeOS data or cookies. The raw address sends the same rule as a header, so opening it directly is as safe.

**Lessons have no network.** The header also sends `default-src 'none'` and allows only inline scripts and styles, and `data:` images and fonts. Without a password the local API answers any request from this computer, so a lesson must not be able to send one.

**A lesson cannot replace itself with another website inside LifeOS.** A sandboxed page may still navigate its own frame. LifeOS pages therefore only allow frames from LifeOS itself.

**Only the owner can open lessons.** `src/proxy.ts` refuses guests, and the service checks again, so an unusual URL that passes the first check still fails the second. The table has no tenant, like the AI chat tables.

**A slug never changes.** Links in notes depend on it. The title can change.

**The owner deletes lessons, agents cannot.** No MCP tool deletes anything in LifeOS.

## Rejected

- **A lesson block inside the note.** It left about 200px for the lesson on a phone, and it would restart when switching between edit and preview.
- **HTML files in `public/lessons/`.** Less code, but each lesson needs a deploy and is public in the repository.

## Writing a lesson

- One HTML file of up to 500,000 characters, with its scripts and styles inline.
- No CDN files, web fonts, `fetch`, `localStorage`, cookies, forms that submit, or popups.
- No page reloads. A sandboxed page reloads without the login cookie and would show the login page.
- Bring its own dark colors with `prefers-color-scheme`, a layout that works at 320px, and `dir="rtl"` for Arabic.
