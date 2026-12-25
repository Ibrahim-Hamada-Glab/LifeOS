import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema";
import { seedOnce } from "./seed";

export type Db = BetterSQLite3Database<typeof schema>;

const BUSY_TIMEOUT_MS = 5000;

// Cached on globalThis so dev hot reloads reuse one connection.
const cache = globalThis as typeof globalThis & { __lifeosDb?: Db };

function openDb(): Db {
  const file = process.env.LIFEOS_DB_PATH ?? path.join(process.cwd(), "data", "lifeos.db");
  mkdirSync(path.dirname(file), { recursive: true });

  const sqlite = new Database(file, { timeout: BUSY_TIMEOUT_MS });
  try {
    // WAL lets the web app and the MCP server read and write at the same time.
    sqlite.pragma("journal_mode = WAL");
    sqlite.pragma("foreign_keys = ON");
    const db = drizzle(sqlite, { schema });
    migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
    seedOnce(db);
    return db;
  } catch (error) {
    sqlite.close();
    throw error;
  }
}

/** Opens the database on first use, applying migrations and starter data. */
export function getDb(): Db {
  return (cache.__lifeosDb ??= openDb());
}
