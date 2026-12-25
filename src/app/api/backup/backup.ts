import path from "node:path";
import { createClient, type Client } from "@libsql/client";
import { and, getTableColumns, getTableName, is, ne, notLike, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { drizzle } from "drizzle-orm/libsql";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { SQLiteTable } from "drizzle-orm/sqlite-core";
import { z } from "zod";
import { getDb, type Db } from "@/db/client";
import { brokenConstraint } from "@/db/errors";
import * as schema from "@/db/schema";
import { InvalidInputError } from "@/services/errors";
import { parseSettings } from "@/services/settings";
import { colorSchema, dateSchema, tagsSchema } from "@/services/validation";

/** Version of the file layout. Changes to the database are covered by schemaVersion. */
const FORMAT_VERSION = 1;
/** Keeps each insert well below SQLite's limit on bound values. */
const INSERT_CHUNK = 500;
/** Marker written by src/db/seed.ts. Without it, starter data is added again on the next start. */
const SEEDED_KEY = "seededAt";
/**
 * AI settings hold API keys, so they stay in this database: never exported, and kept on import.
 * They are left out as a group, so a kept key is never sent to an imported provider or server URL.
 */
const AI_PREFIX = "ai";

type Migrations = Pick<ReturnType<typeof readMigrationFiles>[number], "sql">[];
type Rows = Record<string, unknown>[];

// Read from the schema, so new tables and columns are backed up without changes here.
const TABLES = Object.values<unknown>(schema)
  .filter((value): value is SQLiteTable => is(value, SQLiteTable))
  .map((table) => ({ name: getTableName(table), table }));
const SETTINGS = getTableName(schema.settings);

/** Rows use database column names, because those are what migrations work on. */
export const backupSchema = z.strictObject({
  app: z.literal("lifeos"),
  version: z.literal(FORMAT_VERSION),
  schemaVersion: z.number().int().min(1),
  exportedAt: z.iso.datetime(),
  data: z.record(z.string(), z.array(z.record(z.string(), z.union([z.string(), z.number(), z.null()])))),
});
export type Backup = z.infer<typeof backupSchema>;

/** Fields with a format the column type alone does not describe. */
const FORMATS: Record<string, z.ZodType> = {
  tags: tagsSchema,
  color: colorSchema,
  date: dateSchema,
  dueDate: dateSchema,
  targetDate: dateSchema,
};

const TYPES: Record<string, z.ZodType> = {
  string: z.string(),
  number: z.number().int(),
  boolean: z.boolean(),
  json: z.array(z.unknown()),
};

function rowsSchema(table: SQLiteTable) {
  const fields = Object.entries(getTableColumns(table)).map(([name, column]) => {
    const type = column.enumValues?.length ? z.enum(column.enumValues) : TYPES[column.dataType];
    if (!type) throw new Error(`Backup does not support the column type of ${name}`);
    const value = FORMATS[name] ?? type;
    return [name, column.notNull ? value : value.nullable()] as const;
  });
  return z.array(z.strictObject(Object.fromEntries(fields)));
}

const readMigrations = (): Migrations => readMigrationFiles({ migrationsFolder: path.join(process.cwd(), "drizzle") });

const isLocalSetting = (key: unknown) => key === SEEDED_KEY || String(key).startsWith(AI_PREFIX);

/** Every column in the database. Tables that belong to SQLite, Drizzle or Turso are left out. */
const COLUMNS_QUERY = sql`SELECT t.name || '.' || c.name AS field FROM sqlite_master t JOIN pragma_table_info(t.name) c
  WHERE t.type = 'table' AND t.name <> '__drizzle_migrations' AND substr(t.name, 1, 7) NOT IN ('sqlite_', 'libsql_')`;

/**
 * Stops when the database differs from the schema this app was built with. The MCP server may
 * have updated the shared database while an older web app was still running, which would then
 * skip the tables and columns it does not know.
 */
function assertCurrentSchema(rows: { field: string }[]) {
  const actual = new Set(rows.map((row) => row.field));
  const expected = new Set(
    TABLES.flatMap(({ name, table }) => Object.values(getTableColumns(table)).map((column) => `${name}.${column.name}`)),
  );
  if (actual.size !== expected.size || [...actual].some((field) => !expected.has(field))) {
    throw new InvalidInputError("LifeOS was updated. Restart it, then try again");
  }
}

export async function exportBackup(): Promise<Backup> {
  const db = await getDb();
  // One batch is one transaction, so a write by another process cannot land between two tables.
  const [columns, [{ applied }], ...tableRows] = await db.batch([
    db.all<{ field: string }>(COLUMNS_QUERY),
    // Counted in the database: the files on disk may already be newer than the open database.
    db.all<{ applied: number }>(sql`SELECT count(*) AS applied FROM __drizzle_migrations`),
    ...TABLES.map(({ table }) => db.all<Backup["data"][string][number]>(sql`SELECT * FROM ${table}`)),
  ]);
  assertCurrentSchema(columns);
  const data = Object.fromEntries(TABLES.map(({ name }, index) => [name, tableRows[index]]));
  data[SETTINGS] = data[SETTINGS].filter((row) => !isLocalSetting(row.key));
  return { app: "lifeos", version: FORMAT_VERSION, schemaVersion: applied, exportedAt: new Date().toISOString(), data };
}

/** Fills a database that has the backup's own schema. Names are checked, as they end up in SQL. */
async function loadRows(client: Client, data: Backup["data"]) {
  const { rows: found } = await client.execute(
    "SELECT t.name AS tableName, c.name AS columnName FROM sqlite_master t JOIN pragma_table_info(t.name) c WHERE t.type = 'table'",
  );
  const columnsByTable = new Map<string, string[]>();
  for (const { tableName, columnName } of found) {
    const columns = columnsByTable.get(String(tableName)) ?? [];
    columnsByTable.set(String(tableName), [...columns, String(columnName)]);
  }
  const unknownTable = Object.keys(data).find((name) => !columnsByTable.has(name));
  if (unknownTable) throw new InvalidInputError(`The backup has an unknown table: ${unknownTable}`);

  const inserts = [...columnsByTable].flatMap(([table, columns]) => {
    const rows = data[table];
    if (!rows) throw new InvalidInputError(`The backup is missing a table: ${table}`);
    const known = new Set(columns);
    const insert = `INSERT INTO "${table}" (${columns.map((name) => `"${name}"`).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`;
    return rows.map((row) => {
      const unknownColumn = Object.keys(row).find((name) => !known.has(name));
      if (unknownColumn) throw new InvalidInputError(`The backup has an unknown column: ${table}.${unknownColumn}`);
      return { sql: insert, args: columns.map((name) => row[name] ?? null) };
    });
  });
  await client.batch(inserts, "write");
}

/**
 * Turns a backup into rows for the current schema. It is loaded into a temporary in-memory
 * database at the version it was made with, and the migrations added since then run on it.
 */
export async function upgradeBackup(
  { schemaVersion, data }: Backup,
  migrations = readMigrations(),
): Promise<Record<string, Rows>> {
  if (schemaVersion > migrations.length) {
    throw new InvalidInputError("This backup was made by a newer version of LifeOS. Update LifeOS, then import it again");
  }
  const client = createClient({ url: ":memory:" });
  try {
    // client.migrate keeps foreign keys off while it runs, so table rebuilds do not cascade.
    const migrate = (steps: Migrations) => client.migrate(steps.flatMap((step) => step.sql));
    await migrate(migrations.slice(0, schemaVersion));
    // Rows may come in any order. Links are checked on the real import.
    await client.execute("PRAGMA foreign_keys = OFF");
    await loadRows(client, data);
    await migrate(migrations.slice(schemaVersion));

    const db = drizzle(client, { schema });
    const rows: Record<string, unknown> = {};
    for (const { name, table } of TABLES) rows[name] = await db.select().from(table).all();
    return z.object(Object.fromEntries(TABLES.map(({ name, table }) => [name, rowsSchema(table)]))).parse(rows);
  } catch (error) {
    if (brokenConstraint(error)) {
      throw new InvalidInputError(`The backup has invalid rows: ${(error as Error).message}`);
    }
    throw error;
  } finally {
    client.close();
  }
}

/** Runs as one transaction, after emptying every table except settings. */
async function replaceContent(db: Db, statements: BatchItem<"sqlite">[]) {
  await db.batch([
    // Links are checked when the transaction commits, so table and row order do not matter.
    db.run(sql`PRAGMA defer_foreign_keys = ON`),
    ...TABLES.filter(({ table }) => table !== schema.settings).map(({ table }) => db.delete(table)),
    ...statements,
  ]);
}

/** Replaces everything except AI settings with the backup. On any error the current data stays as it was. */
export async function importBackup(backup: Backup) {
  const db = await getDb();
  assertCurrentSchema(await db.all(COLUMNS_QUERY));
  const data = await upgradeBackup(backup);
  data[SETTINGS] = data[SETTINGS].filter((row) => !isLocalSetting(row.key));
  // Throws on invalid settings, which would stop every page from loading.
  parseSettings(data[SETTINGS] as (typeof schema.settings.$inferSelect)[]);

  const { key } = schema.settings;
  const inserts = TABLES.flatMap(({ name, table }) => {
    const chunks: BatchItem<"sqlite">[] = [];
    for (let start = 0; start < data[name].length; start += INSERT_CHUNK) {
      chunks.push(db.insert(table).values(data[name].slice(start, start + INSERT_CHUNK)));
    }
    return chunks;
  });
  await replaceContent(db, [
    db.delete(schema.settings).where(and(ne(key, SEEDED_KEY), notLike(key, `${AI_PREFIX}%`))),
    ...inserts,
  ]);
}

/** Deletes all content and settings, including saved AI keys. */
export async function clearAllData() {
  const db = await getDb();
  assertCurrentSchema(await db.all(COLUMNS_QUERY));
  await replaceContent(db, [db.delete(schema.settings).where(ne(schema.settings.key, SEEDED_KEY))]);
}
