import { mkdirSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema";
import { seedOnce } from "./seed";

export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

const BUSY_TIMEOUT_MS = 5000;

// Cached on globalThis so dev hot reloads reuse one connection.
const cache = globalThis as typeof globalThis & { __lifeosDb?: Db };

function countMigrations(sqlite: Database.Database): number {
  const table = sqlite.prepare("SELECT 1 FROM sqlite_master WHERE name = '__drizzle_migrations'").get();
  if (!table) return 0;
  return sqlite.prepare("SELECT COUNT(*) FROM __drizzle_migrations").pluck().get() as number;
}

/**
 * Applies pending migrations with foreign keys off. Drizzle rebuilds a table by dropping the old
 * one, which would otherwise cascade to its child rows. The pragma is ignored inside a
 * transaction, so it has to be set out here.
 *
 * Broken links are only reported. The migration is already committed by then, and refusing to
 * open would lock the user out of all their data.
 */
export function applyMigrations(db: Db, migrationsFolder: string) {
  const sqlite = db.$client;
  sqlite.pragma("foreign_keys = OFF");
  const before = countMigrations(sqlite);
  migrate(db, { migrationsFolder });
  sqlite.pragma("foreign_keys = ON");
  if (countMigrations(sqlite) === before) return;

  const broken = sqlite.pragma("foreign_key_check") as { table: string }[];
  if (broken.length > 0) {
    const tables = [...new Set(broken.map((row) => row.table))].join(", ");
    console.warn(`Database has broken links after migrating, in: ${tables}`);
  }
}

function openDb(): Db {
  const file = process.env.LIFEOS_DB_PATH ?? path.join(process.cwd(), "data", "lifeos.db");
  mkdirSync(path.dirname(file), { recursive: true });

  const sqlite = new Database(file, { timeout: BUSY_TIMEOUT_MS });
  try {
    // WAL lets the web app and the MCP server read and write at the same time.
    sqlite.pragma("journal_mode = WAL");
    const db = drizzle(sqlite, { schema });
    applyMigrations(db, path.join(process.cwd(), "drizzle"));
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
