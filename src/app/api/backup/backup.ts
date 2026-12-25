import path from "node:path";
import Database from "better-sqlite3";
import { and, getTableColumns, getTableName, is, ne, notLike, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { SQLiteTable } from "drizzle-orm/sqlite-core";
import { z } from "zod";
import { getDb, type Db } from "@/db/client";
import * as schema from "@/db/schema";
import { InvalidInputError } from "@/services/errors";
import { getSettings } from "@/services/settings";
import { colorSchema, dateSchema, tagsSchema } from "@/services/validation";

/** Version of the file layout. Changes to the database are covered by schemaVersion. */
const FORMAT_VERSION = 1;
/** Keeps each insert well below SQLite's limit on bound values. */
const INSERT_CHUNK = 500;
/** Marker written by src/db/seed.ts. Without it, starter data is added again on the next start. */
const SEEDED_KEY = "seededAt";
/**
 * AI settings hold API keys, so they stay on this computer: never exported, and kept on import.
 * They are left out as a group, so a kept key is never sent to an imported provider or server URL.
 */
const AI_PREFIX = "ai";

type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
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

/**
 * Stops when the database differs from the schema this app was built with. The MCP server may
 * have updated the shared database while an older web app was still running, which would then
 * skip the tables and columns it does not know.
 */
function assertCurrentSchema(tx: Transaction) {
  const rows = tx.all<{ field: string }>(
    sql`SELECT t.name || '.' || c.name AS field FROM sqlite_master t JOIN pragma_table_info(t.name) c
      WHERE t.type = 'table' AND t.name <> '__drizzle_migrations' AND substr(t.name, 1, 7) <> 'sqlite_'`,
  );
  const actual = new Set(rows.map((row) => row.field));
  const expected = new Set(
    TABLES.flatMap(({ name, table }) => Object.values(getTableColumns(table)).map((column) => `${name}.${column.name}`)),
  );
  if (actual.size !== expected.size || [...actual].some((field) => !expected.has(field))) {
    throw new InvalidInputError("LifeOS was updated. Restart it, then try again");
  }
}

export function exportBackup(): Backup {
  // One transaction, so a write by another process cannot land between two tables.
  const { schemaVersion, data } = getDb().transaction((tx) => {
    assertCurrentSchema(tx);
    return {
      // Counted in the database: the files on disk may already be newer than the open database.
      schemaVersion: tx.get<{ applied: number }>(sql`SELECT count(*) AS applied FROM __drizzle_migrations`).applied,
      data: Object.fromEntries(
        TABLES.map(({ name, table }) => [name, tx.all<Backup["data"][string][number]>(sql`SELECT * FROM ${table}`)]),
      ),
    };
  });
  data[SETTINGS] = data[SETTINGS].filter((row) => !isLocalSetting(row.key));
  return { app: "lifeos", version: FORMAT_VERSION, schemaVersion, exportedAt: new Date().toISOString(), data };
}

/** Fills a database that has the backup's own schema. Names are checked, as they end up in SQL. */
function loadRows(sqlite: Database.Database, data: Backup["data"]) {
  const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[];
  const unknownTable = Object.keys(data).find((name) => !tables.includes(name));
  if (unknownTable) throw new InvalidInputError(`The backup has an unknown table: ${unknownTable}`);

  for (const table of tables) {
    const rows = data[table];
    if (!rows) throw new InvalidInputError(`The backup is missing a table: ${table}`);
    const columns = (sqlite.pragma(`table_info("${table}")`) as { name: string }[]).map((column) => column.name);
    const known = new Set(columns);
    const insert = sqlite.prepare(
      `INSERT INTO "${table}" (${columns.map((name) => `"${name}"`).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
    );
    for (const row of rows) {
      const unknownColumn = Object.keys(row).find((name) => !known.has(name));
      if (unknownColumn) throw new InvalidInputError(`The backup has an unknown column: ${table}.${unknownColumn}`);
      insert.run(columns.map((name) => row[name] ?? null));
    }
  }
}

/**
 * Turns a backup into rows for the current schema. It is loaded into a temporary in-memory
 * database at the version it was made with, and the migrations added since then run on it.
 */
export function upgradeBackup({ schemaVersion, data }: Backup, migrations = readMigrations()): Record<string, Rows> {
  if (schemaVersion > migrations.length) {
    throw new InvalidInputError("This backup was made by a newer version of LifeOS. Update LifeOS, then import it again");
  }
  const sqlite = new Database(":memory:");
  try {
    // Table rebuilds must not cascade, and links are checked on the real import. As in
    // src/db/client.ts, the transaction makes SQLite ignore migrations that change this pragma.
    sqlite.pragma("foreign_keys = OFF");
    const migrate = (steps: Migrations) => steps.forEach((step) => step.sql.forEach((statement) => sqlite.exec(statement)));
    sqlite.transaction(() => {
      migrate(migrations.slice(0, schemaVersion));
      loadRows(sqlite, data);
      migrate(migrations.slice(schemaVersion));
    })();

    const db = drizzle(sqlite, { schema });
    const rows = Object.fromEntries(TABLES.map(({ name, table }) => [name, db.select().from(table).all()]));
    return z.object(Object.fromEntries(TABLES.map(({ name, table }) => [name, rowsSchema(table)]))).parse(rows);
  } catch (error) {
    if (error instanceof Database.SqliteError && error.code.startsWith("SQLITE_CONSTRAINT")) {
      throw new InvalidInputError(`The backup has invalid rows: ${error.message}`);
    }
    throw error;
  } finally {
    sqlite.close();
  }
}

function deleteContent(tx: Transaction) {
  // Links are checked when the transaction commits, so table and row order do not matter.
  tx.run(sql`PRAGMA defer_foreign_keys = ON`);
  for (const { table } of TABLES) {
    if (table !== schema.settings) tx.delete(table).run();
  }
}

/** Replaces everything except AI settings with the backup. On any error the current data stays as it was. */
export function importBackup(backup: Backup) {
  const { key } = schema.settings;
  getDb().transaction(
    (tx) => {
      assertCurrentSchema(tx);
      const data = upgradeBackup(backup);
      deleteContent(tx);
      tx.delete(schema.settings)
        .where(and(ne(key, SEEDED_KEY), notLike(key, `${AI_PREFIX}%`)))
        .run();
      for (const { name, table } of TABLES) {
        const rows = table === schema.settings ? data[name].filter((row) => !isLocalSetting(row.key)) : data[name];
        for (let start = 0; start < rows.length; start += INSERT_CHUNK) {
          tx.insert(table).values(rows.slice(start, start + INSERT_CHUNK)).run();
        }
      }
      getSettings(); // Throws on invalid settings, which would stop every page from loading.
    },
    { behavior: "immediate" },
  );
}

/** Deletes all content and settings, including saved AI keys. */
export function clearAllData() {
  getDb().transaction(
    (tx) => {
      assertCurrentSchema(tx);
      deleteContent(tx);
      tx.delete(schema.settings).where(ne(schema.settings.key, SEEDED_KEY)).run();
    },
    { behavior: "immediate" },
  );
}
