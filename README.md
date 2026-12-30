<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/lifeos-logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/lifeos-logo-light.svg" />
    <img src="./docs/assets/lifeos-logo-dark.svg" alt="LifeOS — Personal workspace for notes, tasks, focus & AI" width="520" />
  </picture>

  <p>
    <strong>A calm, local-first personal workspace</strong> bringing together notes, recurring tasks, a built-in Pomodoro focus timer, quick capture inbox, habits, daily journal, projects, AI chat, and an MCP server.
  </p>

  <p>
    <a href="https://github.com/Ibrahim-Hamada-Glab/LifeOS/actions/workflows/ci.yml">
      <img src="https://github.com/Ibrahim-Hamada-Glab/LifeOS/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI" />
    </a>
    <a href="https://github.com/Ibrahim-Hamada-Glab/LifeOS/actions/workflows/codeql.yml">
      <img src="https://github.com/Ibrahim-Hamada-Glab/LifeOS/actions/workflows/codeql.yml/badge.svg?branch=main" alt="CodeQL" />
    </a>
    <img src="https://img.shields.io/badge/Next.js-16-0F172A?logo=nextdotjs&logoColor=white" alt="Next.js 16" />
    <img src="https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white" alt="TypeScript 7" />
    <img src="https://img.shields.io/badge/SQLite%20%2F%20Turso-Drizzle-003D2E" alt="SQLite / Turso with Drizzle" />
    <img src="https://img.shields.io/badge/i18n-EN%20%7C%20%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9%20RTL-FF6B2C" alt="English and Arabic RTL" />
  </p>

  <p>
    <a href="#features">Features</a> ·
    <a href="#quick-start">Quick Start</a> ·
    <a href="#keyboard-shortcuts">Shortcuts</a> ·
    <a href="#deploy-to-vercel">Deploy to Vercel</a> ·
    <a href="#connect-ai-agents-mcp">MCP &amp; AI</a> ·
    <a href="#back-up-your-data">Backups</a> ·
    <a href="#architecture-and-ci">Architecture</a>
  </p>
</div>

---

By default everything stays on your computer in `data/lifeos.db` (SQLite) with no login required. When you want access from anywhere, [deploy to Vercel](#deploy-to-vercel) with a cloud Turso database, password protection, private Blob image storage, and optional isolated guest sessions.

## Features

| Area | What's Included |
| --- | --- |
| **Dashboard (`/`)** | Daily briefing with Today's Tasks, Today's Focus time total, quick capture trigger, habit check-ins, and active project progress. |
| **Quick Capture Inbox (`/inbox`)** | Capture thoughts anywhere via `Alt + I`, top-bar, or Dashboard—with optional browser **Web Speech API voice-to-text** (Arabic & English)—then convert items into tasks or notes in one click. |
| **Tasks & Focus Timer (`/tasks`)** | List and Kanban views, priorities, tags, **recurring tasks** (`daily`, `weekly`, `monthly` with custom intervals), and a persistent **Pomodoro Focus Timer** (`25m` / `5m` / `15m` / `1m`) floating across pages with logged task time, chime, and desktop notifications. |
| **Notes (`/notes`)** | Nested Markdown pages, favorites, project links, interactive **tables**, and **image uploads** (local `public/uploads/` or private Vercel Blob). |
| **Lessons (`/lessons`)** | Interactive HTML lessons that AI agents add through MCP. They run in a sandbox without access to your data, and notes link to them with `[[lesson:slug]]`. See [docs/lesson-blocks.md](docs/lesson-blocks.md). |
| **Insights (`/insights`)** | Focus time and completed tasks for the last 7 days compared with the 7 before, time per day and project, projects that got no time, and manual time entry. |
| **Calendar, Habits & Journal** | Month/day schedule view (`/calendar`), daily habit tracker with streaks (`/habits`), and a daily Markdown journal. |
| **Outlook calendar** | Optional, owner only. Shows meetings from a published ICS link on the dashboard and `/calendar`, with Teams join links and one-click meeting notes. Set it up on the Settings page and sync with **Sync now**. |
| **Azure DevOps** | Optional, owner only. Syncs the open work items assigned to you into `/tasks` (up to 200) with a `#123` badge linking back. LifeOS is read-only unless you turn on **state write-back** in Settings, which lets you pick a new ADO state from the `/tasks` list (ticking a task done never writes to ADO). Needs `AZURE_DEVOPS_PAT` and `AZURE_DEVOPS_ORG_URL` on the server; the project is chosen in Settings. A new sync keeps the title, status, priority and due date you edited in LifeOS. A deleted synced task comes back while its work item is still open. |
| **Power Automate → Inbox** | Optional, owner only. A flow posts flagged Outlook emails and Teams messages to `/api/integrations/webhook`; they land in `/inbox` with an **Open source** link, and repeat deliveries are ignored. |
| **Teams daily briefing** | Optional, owner only. Posts today's tasks, meetings and habits to a Teams workflow webhook, on demand or every morning. |
| **Projects (`/projects`)** | Group related tasks and notes with target dates, custom colors, and live completion progress. |
| **Built-in AI Chat (`/chat`)** | Full-page chat and slide-over assistant with workspace tool calling and background streaming replies that survive navigation. Supports **Anthropic Claude**, **Google Gemini**, and **OpenAI-compatible / local Ollama**. |
| **MCP Server (`mcp/`)** | Local stdio and remote HTTP (`/api/mcp`) Model Context Protocol server exposing 26 workspace tools and 3 resources to Claude Code, Claude Desktop, and Antigravity (`agy`). |
| **Bilingual & Calm UI** | Full **English** and **Arabic (`العربية`)** localization with LTR/RTL layout mirroring, `dir="auto"` content, Light/Dark themes, and command palette (`Ctrl/Cmd + K`). |

## Tech Stack

- **Framework:** Next.js 16 (App Router, Turbopack), React 19, TypeScript
- **Styling:** Tailwind CSS v4 (evergreen + signal orange tokens; see [DESIGN.md](./DESIGN.md))
- **Database:** SQLite / Turso (`@libsql/client`) with Drizzle ORM migrations (`drizzle/`)
- **Internationalization:** `i18next` + `react-i18next` (EN + AR with 6-form Arabic plurals)
- **AI & Agents:** Native SSE chat providers + `@modelcontextprotocol/sdk`
- **Quality & CI:** Vitest, GitHub Actions CI, CodeQL (`javascript-typescript` + `actions`), and Dependabot

## Quick Start

Requires **Node.js 22+**.

```sh
npm install
npm run build
npm start
```

Open [http://localhost:3000](http://localhost:3000). For development with hot reload, run `npm run dev`.

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the local development server on `localhost:3000` |
| `npm run build` | Run remote DB migrations (if Turso env vars are set) and build Next.js |
| `npm start` | Start the production Next.js server |
| `npm run typecheck` | Run `tsc --noEmit` (run `npx next typegen` first on a fresh checkout) |
| `npm test` | Run all Vitest unit and integration test suites |
| `npm run db:generate` | Generate a new Drizzle migration from `src/db/schema.ts` |
| `npm run db:migrate` | Apply database migrations and seed starter data |
| `npm run build:mcp` | Bundle the standalone MCP server to `mcp/server.mjs` |
| `npm run mcp` | Run the MCP server directly from TypeScript source |

## Keyboard Shortcuts

Shortcuts work on both Latin and non-Latin (including Arabic) keyboard layouts:

| Shortcut | Action |
| --- | --- |
| `Ctrl / Cmd + K` | Open Command Palette & global search |
| `Ctrl / Cmd + \` | Open or close the menu |
| `Alt + I` | Open Quick Capture Inbox popup |
| `Alt + T` | Quick-add a new task |
| `Alt + N` | Quick-add a new note |
| `?` | Show keyboard shortcuts dialog |

## Deploy to Vercel

1. Create a database at [turso.tech](https://turso.tech) and copy its URL (`libsql://…`) and auth token.
2. Import this repository in Vercel and configure the required environment variables before your first deployment:

| Variable | Required | Purpose |
| --- | --- | --- |
| `TURSO_DATABASE_URL` | Cloud | Turso database URL (`libsql://…`). Set both `TURSO_*` vars or neither. |
| `TURSO_AUTH_TOKEN` | Cloud | Turso auth token. |
| `APP_PASSWORD` | Cloud | Login page password. Use a strong password—without it, a deployed instance refuses all requests. |
| `MCP_API_KEY` | Cloud MCP | Bearer token for `/api/mcp` (generate with `openssl rand -hex 32`). |
| `BLOB_READ_WRITE_TOKEN` | Optional | Private Vercel Blob store token for note images (locally saved to `public/uploads/`). |
| `AUTH_SECRET` | Optional | Extra session-cookie signing secret. Changing `APP_PASSWORD` or `AUTH_SECRET` logs out all devices. |
| `LIFEOS_TIMEZONE` | Optional | Fallback IANA timezone (e.g., `Africa/Cairo`, `Europe/London`) for MCP, cron, and first-visit SSR. Browser sessions automatically detect and sync their own local timezone via the `lifeos_tz` cookie (defaults to `Africa/Cairo` on Vercel). |
| `GUEST_MODE` | Optional | Set to `1` to add **Continue as guest** on `/login` (requires `APP_PASSWORD`). Guests get isolated sample data automatically cleaned up after inactivity; AI chat, uploads, lessons, backups, and MCP stay owner-only. |
| `CRON_SECRET` | Optional | Secret authorizing Vercel's daily cron jobs: guest cleanup (`/api/cron/guests`) and the Teams briefing (`/api/cron/integrations`). |
| `AZURE_DEVOPS_PAT` | Optional | Azure DevOps personal access token with `Work Items (Read)` (or `Work Items (Read & Write)` if you turn on state write-back in Settings), and `Code (Read)` to show pull requests. Kept only on the server, never in the database. Add it to Production only. |
| `AZURE_DEVOPS_ORG_URL` | Optional | The organization the token belongs to, such as `https://dev.azure.com/your-organization`. Set both `AZURE_DEVOPS_*` vars or neither, and redeploy after changing them. |
| `LIFEOS_MIGRATE_ON_START` | Optional | Set to `1` to run migrations on serverless cold start (normally handled at build time; leave unset). |

3. Deploy, open the site, and sign in. The build applies migrations and starter data automatically. If you change `TURSO_*` variables later, redeploy so the new database is initialized.

> **Notes on Guest Mode & Large Backups:**
> - LifeOS allows up to 50 concurrent guests (and 3 per IP on Vercel; behind another proxy, rate-limit at the proxy).
> - To migrate data from local to Vercel, export a JSON backup in **Settings** and import it on your deployment. Backups over 1 MB are compressed before upload. Vercel accepts up to 4.5 MB after compression, so import larger ones by running LifeOS locally with your `TURSO_*` variables set. That accepts up to 10 MB compressed, or 50 MB uncompressed.
> - All variables also work locally in `.env.local` (see [`.env.example`](./.env.example)); leave them unset for offline, no-login mode.

## Power Automate and Teams

Both are set up in **Settings → Integrations**, and need a public HTTPS deployment (with `APP_PASSWORD`, only the webhook and cron paths are open without a login, each with its own token).

- **Into the Inbox:** generate the webhook secret (shown once). In Power Automate, add an **HTTP** action: `POST https://<your-app>/api/integrations/webhook`, headers `Authorization: Bearer <secret>` and `Content-Type: application/json`, with one of the JSON bodies shown in Settings. The HTTP action needs a premium Power Automate plan. `webLink` must be an Outlook or Teams `https` address.
- **Out to Teams:** create a Teams workflow that posts to a channel when a webhook request is received, and paste its URL in Settings. **Send briefing now** tests it. The daily job runs at 04:00 UTC and uses `LIFEOS_TIMEZONE` and the meetings from the last calendar sync.

## Connect AI Agents (MCP)

### Remote: Your Deployed LifeOS

Your deployed app exposes all MCP tools over Streamable HTTP at `https://your-app.vercel.app/api/mcp` with `Authorization: Bearer <MCP_API_KEY>`. On **Settings → Remote (Vercel)** you can copy a ready-to-paste config.

For **Claude Code**:

```sh
claude mcp add --transport http --scope user lifeos https://your-app.vercel.app/api/mcp --header "Authorization: Bearer YOUR_MCP_API_KEY"
```

For **Claude Desktop** and **Antigravity (`agy`)** via `mcp-remote`:

```json
{
  "mcpServers": {
    "lifeos": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://your-app.vercel.app/api/mcp", "--header", "Authorization:${AUTH_HEADER}"],
      "env": { "AUTH_HEADER": "Bearer YOUR_MCP_API_KEY" }
    }
  }
}
```

### Local: LifeOS on Your Computer

The local stdio MCP server shares the same SQLite database as the web app, so both can run concurrently.

1. **Build the bundle** (repeat after pulling updates, then restart your MCP client):

```sh
npm run build:mcp
```

2. **Add `lifeos` to your client** (or copy the pre-filled JSON from **Settings**; on Windows escape backslashes as `\\`):

```json
{
  "mcpServers": {
    "lifeos": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": ["C:\\path\\to\\LifeOS\\mcp\\server.mjs"]
    }
  }
}
```

| Client | Config Location |
| --- | --- |
| Claude Desktop | `claude_desktop_config.json` (Settings → Developer → Edit Config) |
| Claude Code | `.mcp.json` in a project, or `claude mcp add lifeos --scope user -- "C:\Program Files\nodejs\node.exe" "C:\path\to\LifeOS\mcp\server.mjs"` |
| Antigravity (`agy`) | `~/.gemini/config/mcp_config.json` |

3. **Restart the client.** Do not use `npm run mcp` as the client command—npm prints extra output that breaks stdio framing. If you override `LIFEOS_DB_PATH` for the web app, pass the same absolute path in an `env` object alongside `args`. The local server does not read `.env.local`, so to sync Azure DevOps from it, add both `AZURE_DEVOPS_*` variables there too.

### Available MCP Tools & Resources

| Area | Tools |
| --- | --- |
| **Overview** | `get_today_summary`, `search_all` |
| **Inbox** | `add_inbox_item`, `list_inbox` |
| **Focus** | `get_focus_stats` |
| **Notes** | `list_notes`, `get_note`, `create_note`, `update_note` |
| **Lessons** | `list_lessons`, `get_lesson`, `create_lesson`, `update_lesson` |
| **Tasks** | `list_tasks`, `create_task`, `update_task`, `complete_task` |
| **Projects** | `list_projects`, `create_project`, `get_project_progress` |
| **Habits** | `list_habits`, `log_habit` |
| **Journal** | `get_journal`, `upsert_journal` |
| **Calendar** | `list_calendar_events`, `sync_integrations` |

**Resources:** `lifeos://today`, `lifeos://projects`, and `lifeos://notes/{id}`. No MCP tool deletes records, though update tools replace the provided fields.

## Back Up Your Data

On the **Settings** page you can export all workspace data as a single JSON file, restore a backup, or clear everything:

- **Atomic replace:** Import replaces all current data; if validation fails, nothing is modified.
- **Schema upgrades:** Backups from older versions of LifeOS are automatically upgraded on import.
- **Images:** Note images are stored separately (`public/uploads/` locally or your Vercel Blob store) and are not embedded in the JSON export.
- **Azure DevOps:** The organization and project are never exported, and the token is not in the database. Synced tasks and their work item links are.
- **Webhooks:** The webhook secret, Teams webhook URL and schedule are never exported. Source links of inbox items, tasks and notes are.
- **Calendar:** The Outlook link and the synced meetings are never exported. Importing keeps them; clearing removes them. Meeting notes are ordinary notes and are exported.
- **Privacy & AI keys:** Exports include chat histories, so keep backup files private. AI provider API keys are never exported (importing preserves existing DB keys; clearing removes them). Keys are stored as plain text in the database, so keep `data/lifeos.db` and Turso credentials private.

## Architecture and CI

```text
src/
├── app/            # Next.js App Router pages and /api/* route handlers
├── components/     # Feature workspaces (dashboard, inbox, focus, tasks, notes, chat, shell)
├── db/             # Drizzle schema (schema.ts) and libSQL/SQLite client
├── i18n/           # English (en/) and Arabic (ar/) dictionaries and formatting helpers
├── lib/            # Auth, tenant context, shortcuts, dates, client fetch, limits
└── services/       # Framework-free business logic shared by web routes, AI chat, and MCP
mcp/                # Standalone stdio + HTTP MCP server (built to mcp/server.mjs)
drizzle/            # SQLite/Turso migrations
.github/workflows/  # CI (branch naming, typecheck, tests, builds) and CodeQL
```

- **Design system:** [DESIGN.md](./DESIGN.md)
- **Product scope:** [PRODUCT.md](./PRODUCT.md)
- **AI review invariants:** [GEMINI.md](./GEMINI.md)
