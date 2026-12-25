import { existsSync } from "node:fs";
import path from "node:path";
import { handle } from "@/lib/api";

export type McpConfig = { nodePath: string; serverPath: string; isBuilt: boolean; dbPath: string | null };

export const dynamic = "force-dynamic";

/** Absolute paths on this computer for the MCP setup snippets. */
export const GET = handle((): McpConfig => {
  const serverPath = path.join(process.cwd(), "mcp", "server.mjs");
  const customDb = process.env.LIFEOS_DB_PATH;
  return {
    // The same Node that runs the app, so the native SQLite module matches.
    nodePath: process.execPath,
    serverPath,
    isBuilt: existsSync(serverPath),
    dbPath: customDb ? path.resolve(customDb) : null,
  };
});
