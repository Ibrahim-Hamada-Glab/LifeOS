import { mkdirSync } from "node:fs";
import path from "node:path";
import { createClient, type Client } from "@libsql/client";
import { count, sql } from "drizzle-orm";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { sqliteTable } from "drizzle-orm/sqlite-core";
import * as schema from "./schema";
import { seedOnce } from "./seed";

export type Db = LibSQLDatabase<typeof schema> & { $client: Client };

const BUSY_TIMEOUT_MS = 5000;

// Cached on globalThis so dev hot reloads reuse one connection.
const cache = globalThis as typeof globalThis & { __lifeosDb?: Promise<Db> };

const migrationsTable = sqliteTable("__drizzle_migrations", {});

/**
 * Applies pending migrations. The libSQL migrator runs them in one transaction with foreign keys
 * off, because Drizzle rebuilds a table by dropping the old one, which would otherwise cascade to
 * its child rows.
 *
 * Broken links are only reported. The migration is already committed by then, and refusing to
 * open would lock the user out of all their data.
 */
export async function applyMigrations(db: Db, migrationsFolder: string) {
  const countApplied = async () => (await db.select({ value: count() }).from(migrationsTable).get())?.value ?? 0;
  const tables = await db.all(sql`SELECT 1 FROM sqlite_master WHERE name = '__drizzle_migrations'`);
  const before = tables.length > 0 ? await countApplied() : 0;
  try {
    await migrate(db, { migrationsFolder });
  } catch {
    // Another process may have applied the same migrations first. If not, this fails again.
    await migrate(db, { migrationsFolder });
  }
  if ((await countApplied()) === before) return;

  const broken = await db.all<{ table: string }>(sql`PRAGMA foreign_key_check`);
  if (broken.length > 0) {
    const names = [...new Set(broken.map((row) => row.table))].join(", ");
    console.warn(`Database has broken links after migrating, in: ${names}`);
  }
}

/** A `file:` URL that keeps characters such as # and % in folder names. */
export const toFileUrl = (file: string) =>
  `file:${encodeURI(path.resolve(file).replaceAll("\\", "/")).replaceAll("#", "%23").replaceAll("?", "%3F")}`;

/** Turso when its variables are set, otherwise a file on this computer. */
function connect(): Client {
  const { TURSO_DATABASE_URL: url, TURSO_AUTH_TOKEN: authToken, LIFEOS_DB_PATH, VERCEL } = process.env;
  if (url && authToken) return createClient({ url, authToken });
  if (url || authToken) throw new Error("Set both TURSO_DATABASE_URL and TURSO_AUTH_TOKEN, or neither");
  if (VERCEL) throw new Error("Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN: files are not kept on Vercel");

  const file = LIFEOS_DB_PATH ?? path.join(process.cwd(), "data", "lifeos.db");
  mkdirSync(path.dirname(file), { recursive: true });
  return createClient({ url: toFileUrl(file), timeout: BUSY_TIMEOUT_MS });
}

async function openDb(): Promise<Db> {
  const client = connect();
  try {
    // WAL lets the web app and the MCP server read and write at the same time.
    if (client.protocol === "file") await client.execute("PRAGMA journal_mode = WAL");
    const db = drizzle(client, { schema });
    await applyMigrations(db, path.join(process.cwd(), "drizzle"));
    await seedOnce(db);
    return db;
  } catch (error) {
    client.close();
    throw error;
  }
}

/** Opens the database on first use, applying migrations and starter data. */
export function getDb(): Promise<Db> {
  return (cache.__lifeosDb ??= openDb().catch((error) => {
    cache.__lifeosDb = undefined; // Try again on the next request.
    throw error;
  }));
}
