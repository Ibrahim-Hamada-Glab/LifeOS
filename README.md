# LifeOS

Notes, tasks, habits, a journal and projects in one place. Everything is stored on your computer in `data/lifeos.db` (SQLite).

## Run it

```sh
npm install
npm run build
npm start
```

Open http://localhost:3000. For development, use `npm run dev`.

If `npm install` fails while compiling `better-sqlite3`, run `npm install --ignore-scripts`. The package already includes ready-made binaries for Windows, macOS and Linux.

| Command | What it does |
| --- | --- |
| `npm run typecheck` | Check types |
| `npm test` | Run all tests |
| `npm run build:mcp` | Build the MCP server to `mcp/server.mjs` |
| `npm run mcp` | Run the MCP server from source |

## Connect AI agents (MCP)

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
- Backups from older versions of LifeOS are upgraded when you import them.
- The export includes your chats, so keep the file private.
- AI settings, including API keys, are never exported. Importing keeps the ones on this computer, and clearing deletes them. Keys are stored as plain text in `data/lifeos.db`, so do not share that file.
