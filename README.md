# LifeOS

Notes, tasks, habits, a journal and projects in one place. By default everything is stored on your computer in `data/lifeos.db` (SQLite). You can also [deploy it to Vercel](#deploy-to-vercel) with a cloud database.

## Run it

```sh
npm install
npm run build
npm start
```

Open http://localhost:3000. For development, use `npm run dev`.

| Command | What it does |
| --- | --- |
| `npm run typecheck` | Check types |
| `npm test` | Run all tests |
| `npm run db:migrate` | Set up or migrate the configured database |
| `npm run build:mcp` | Build the MCP server to `mcp/server.mjs` |
| `npm run mcp` | Run the MCP server from source |

## Deploy to Vercel

1. Create a database at [turso.tech](https://turso.tech) and copy its URL (`libsql://…`) and an auth token.
2. Import this repository in Vercel and add these environment variables before the first deployment:

| Variable | Value |
| --- | --- |
| `TURSO_DATABASE_URL` | The database URL from Turso |
| `TURSO_AUTH_TOKEN` | The database token from Turso |
| `APP_PASSWORD` | The password for the login page. Use a long one, because anyone can reach the page |
| `MCP_API_KEY` | A random key for AI agents, such as the output of `openssl rand -hex 32` |

3. Deploy, open the site and log in. The build applies database migrations and starter data before the app goes live. If you change the `TURSO_` variables later, redeploy so the build sets up the new database.

To add images to notes on the deployed app, create a **private** Blob store under Vercel → Storage, connect it to the project with a read-write token, and check that `BLOB_READ_WRITE_TOKEN` is set. Images then load through LifeOS, behind the login.

More variables are optional:

- `LIFEOS_TIMEZONE`, such as `Europe/London`. Vercel runs in UTC, so without it "today" can be the wrong date around midnight.
- `AUTH_SECRET`, an extra secret for signing the session cookie.
- `GUEST_MODE=1`, to add **Continue as guest** to the login page. Each guest gets separate sample data in your database. AI chat, image uploads, backups and MCP stay yours alone. A guest's access ends about 5 minutes after the last guest tab closes, or after 24 hours if the browser never reports it. The data is deleted when the next guest starts or by the daily job.
  LifeOS allows 50 guests at once. On Vercel it also allows only 3 per address; elsewhere the address cannot be trusted, so limit requests in your own proxy.
- `CRON_SECRET`, a random key that lets Vercel's daily job delete ended guests.
- `LIFEOS_MIGRATE_ON_START=1`, to also run migrations and starter data on the first request of a serverless instance. Normally the build does this, so leave it unset.

Changing `APP_PASSWORD` or `AUTH_SECRET` logs out every device. Without `APP_PASSWORD`, a deployed LifeOS refuses all requests.

To move your data, export a backup from your local LifeOS and import it on the deployed one. Vercel rejects requests above 4.5 MB, so to import a larger backup, start LifeOS on your computer with the two `TURSO_` variables set and import it there.

The same variables work locally in `.env.local`; see `.env.example`. Leave them all out to stay offline with no login.

## Connect AI agents (MCP)

### Remote: your deployed LifeOS

The deployed app serves the same tools at `https://your-app.vercel.app/api/mcp`. Every request needs the header `Authorization: Bearer <MCP_API_KEY>`. On the Settings page of the deployed app, choose **Remote (Vercel)** to copy the config for your client.

For Claude Code:

```sh
claude mcp add --transport http --scope user lifeos https://your-app.vercel.app/api/mcp --header "Authorization: Bearer YOUR_MCP_API_KEY"
```

For Claude Desktop and agy, which connect through `mcp-remote`:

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

### Local: LifeOS on this computer

The `lifeos` MCP server lets AI agents on your computer read and update your data. It uses the same database as the web app, and both can run at the same time.

**1. Build the server** in the LifeOS folder. After you update LifeOS, repeat this and restart the web app.

```sh
npm run build:mcp
```

**2. Add it to your client.** The Settings page shows this config with your own paths, ready to copy. To write it by hand, replace both paths below with absolute paths on your computer. On Windows, write each `\` as `\\` in JSON files. If the file already lists other servers, add only the `lifeos` entry.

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

| Client | Where the JSON goes |
| --- | --- |
| Claude Desktop | `claude_desktop_config.json`. Open it from Settings → Developer → Edit Config |
| Claude Code | `.mcp.json` in a project folder, or use the command below |
| agy (Antigravity) | `~/.gemini/config/mcp_config.json` |

To add it to Claude Code for every project:

```sh
claude mcp add lifeos --scope user -- "C:\Program Files\nodejs\node.exe" "C:\path\to\LifeOS\mcp\server.mjs"
```

**3. Restart the client**, then ask it something like "What is on my LifeOS list today?"

Do not use `npm run mcp` as the client command: npm prints extra text that breaks the connection.

If you set `LIFEOS_DB_PATH` for the web app, set the same absolute path for the MCP server, in an `env` object next to `args`.

### Tools

| Area | Tools |
| --- | --- |
| Overview | `get_today_summary`, `search_all` |
| Notes | `list_notes`, `get_note`, `create_note`, `update_note` |
| Tasks | `list_tasks`, `create_task`, `update_task`, `complete_task` |
| Projects | `list_projects`, `create_project`, `get_project_progress` |
| Habits | `list_habits`, `log_habit` |
| Journal | `get_journal`, `upsert_journal` |

Resources: `lifeos://today`, `lifeos://projects` and `lifeos://notes/{id}`. No tool deletes anything, but updates replace the old text.

## Back up your data

On the Settings page you can export everything as one JSON file, restore it, or clear all data.

- **Import replaces everything** you have now. If the file is not valid, nothing changes.
- Removing an image or its note does not delete the image file.
- Note images are not part of a backup. Copy `public/uploads/` yourself, or keep the same Blob store.
- Backups from older versions of LifeOS are upgraded when you import them.
- The export includes your chats, so keep the file private.
- AI settings, including API keys, are never exported. Importing keeps the ones already in the database, and clearing deletes them. Keys are stored as plain text in the database (`data/lifeos.db` or Turso), so do not share it.
