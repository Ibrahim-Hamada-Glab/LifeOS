import path from "node:path";
import { createClient, type Client } from "@libsql/client";
import { and, eq, getTableColumns, getTableName, is, isNotNull, ne, notLike, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { drizzle } from "drizzle-orm/libsql";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { SQLiteTable } from "drizzle-orm/sqlite-core";
import { z } from "zod";
import type { Db } from "@/db/client";
import { brokenConstraint } from "@/db/errors";
import * as schema from "@/db/schema";
import { InvalidInputError } from "@/services/errors";
import { INTEGRATION_PREFIX } from "@/services/integrations/config";
import { getOwnerDb } from "@/services/scope";
import { parseSettings } from "@/services/settings";
import { colorSchema, dateSchema, externalMetadataSchema, lessonSlugSchema, syncedSnapshotSchema, tagsSchema } from "@/services/validation";

/** Version of the file layout. Changes to the database are covered by schemaVersion. */
const FORMAT_VERSION = 1;
/** Keeps each insert well below SQLite's limit on bound values. */
const INSERT_CHUNK = 500;
/** Keeps large HTML rows from turning one INSERT into a multi-megabyte SQL statement. */
const INSERT_CHUNK_BYTES = 1_000_000;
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
const ALL_TABLES = Object.values<unknown>(schema)
  .filter((value): value is SQLiteTable => is(value, SQLiteTable))
  .map((table) => ({ name: getTableName(table), table, tenantColumn: getTableColumns(table).tenantId }));
const TENANTS = getTableName(schema.tenants);
const TENANT_COLUMN = "tenantId";
/** Local copies of outside feeds, rebuilt by syncing, that should not leave this database. */
const CACHE_TABLES = new Set<string>([getTableName(schema.calendarEvents), getTableName(schema.pullRequests)]);
/** Everything a backup holds. Tenants are left out, because a backup only covers the owner. */
const TABLES = ALL_TABLES.filter(({ name }) => name !== TENANTS && !CACHE_TABLES.has(name));
type BackupTable = (typeof TABLES)[number];

/** Leaves guests' rows out. Chat tables have no tenant, because only the owner can chat. */
const ownerRows = ({ tenantColumn }: BackupTable) =>
  tenantColumn ? eq(tenantColumn, schema.OWNER_TENANT) : undefined;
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
  slug: lessonSlugSchema,
  date: dateSchema,
  dueDate: dateSchema,
  targetDate: dateSchema,
  // Rendered as a link, so a file cannot bring in another kind of address.
  externalUrl: z.url({ protocol: /^https$/ }),
  syncedSnapshot: syncedSnapshotSchema,
  externalMetadata: externalMetadataSchema,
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

const isLocalSetting = (key: unknown) => 
  key === SEEDED_KEY || String(key).startsWith(AI_PREFIX) || String(key).startsWith(INTEGRATION_PREFIX);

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
    ALL_TABLES.flatMap(({ name, table }) => Object.values(getTableColumns(table)).map((column) => `${name}.${column.name}`)),
  );
  if (actual.size !== expected.size || [...actual].some((field) => !expected.has(field))) {
    throw new InvalidInputError("LifeOS was updated. Restart it, then try again", "backupOutdatedApp");
  }
}

export async function exportBackup(): Promise<Backup> {
  const db = await getOwnerDb();
  // One batch is one transaction, so a write by another process cannot land between two tables.
  const [columns, [{ applied }], ...tableRows] = await db.batch([
    db.all<{ field: string }>(COLUMNS_QUERY),
    // Counted in the database: the files on disk may already be newer than the open database.
    db.all<{ applied: number }>(sql`SELECT count(*) AS applied FROM __drizzle_migrations`),
    ...TABLES.map((entry) =>
      db.all<Backup["data"][string][number]>(sql`SELECT * FROM ${entry.table} WHERE ${ownerRows(entry) ?? sql`1`}`),
    ),
  ]);
  assertCurrentSchema(columns);
  const data = Object.fromEntries(TABLES.map(({ name }, index) => [name, tableRows[index]]));
  // A backup only holds the owner's rows, so their tenant says nothing.
  for (const rows of Object.values(data)) for (const row of rows) delete row[TENANT_COLUMN];
  data[SETTINGS] = data[SETTINGS].filter((row) => !isLocalSetting(row.key));
  return { app: "lifeos", version: FORMAT_VERSION, schemaVersion: applied, exportedAt: new Date().toISOString(), data };
}

/**
 * Fills a database that has the backup's own schema. Names are checked, as they end up in SQL.
 * Every row becomes the owner's, so the file cannot decide whose data it is.
 */
async function loadRows(client: Client, data: Backup["data"]) {
  const { rows: found } = await client.execute(
    "SELECT t.name AS tableName, c.name AS columnName FROM sqlite_master t JOIN pragma_table_info(t.name) c WHERE t.type = 'table'",
  );
  const columnsByTable = new Map<string, string[]>();
  for (const { tableName, columnName } of found) {
    if (tableName === TENANTS || CACHE_TABLES.has(String(tableName))) continue;
    const columns = columnsByTable.get(String(tableName)) ?? [];
    columnsByTable.set(String(tableName), [...columns, String(columnName)]);
  }
  const unknownTable = Object.keys(data).find((name) => !columnsByTable.has(name));
  if (unknownTable) throw new InvalidInputError(`The backup has an unknown table: ${unknownTable}`, "backupInvalid");

  const inserts = [...columnsByTable].flatMap(([table, columns]) => {
    const rows = data[table];
    if (!rows) throw new InvalidInputError(`The backup is missing a table: ${table}`, "backupInvalid");
    const known = new Set(columns);
    const insert = `INSERT INTO "${table}" (${columns.map((name) => `"${name}"`).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`;
    return rows.map((row) => {
      const unknownColumn = Object.keys(row).find((name) => !known.has(name));
      if (unknownColumn) throw new InvalidInputError(`The backup has an unknown column: ${table}.${unknownColumn}`, "backupInvalid");
      return { sql: insert, args: columns.map((name) => (name === TENANT_COLUMN ? schema.OWNER_TENANT : (row[name] ?? null))) };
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
    throw new InvalidInputError(
      "This backup was made by a newer version of LifeOS. Update LifeOS, then import it again",
      "backupNewer",
    );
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
      throw new InvalidInputError(`The backup has invalid rows: ${(error as Error).message}`, "backupInvalid");
    }
    throw error;
  } finally {
    client.close();
  }
}

/** Runs as one transaction, after deleting the owner's rows from every table except settings. */
async function replaceContent(db: Db, statements: BatchItem<"sqlite">[]) {
  await db.batch([
    // Links are checked when the transaction commits, so table and row order do not matter.
    db.run(sql`PRAGMA defer_foreign_keys = ON`),
    ...TABLES.filter(({ table }) => table !== schema.settings).map((entry) => db.delete(entry.table).where(ownerRows(entry))),
    ...statements,
  ]);
}

export function chunkRowsForInsert<T>(rows: readonly T[], maxBytes = INSERT_CHUNK_BYTES): T[][] {
  const chunks: T[][] = [];
  let current: T[] = [];
  let bytes = 0;
  for (const row of rows) {
    const rowBytes = Buffer.byteLength(JSON.stringify(row), "utf8");
    if (current.length > 0 && (current.length >= INSERT_CHUNK || bytes + rowBytes > maxBytes)) {
      chunks.push(current);
      current = [row];
      bytes = rowBytes;
    } else {
      current.push(row);
      bytes += rowBytes;
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/** Replaces everything except AI and integration settings with the backup. On any error the current data stays as it was. */
export async function importBackup(backup: Backup) {
  const db = await getOwnerDb();
  assertCurrentSchema(await db.all(COLUMNS_QUERY));
  const data = await upgradeBackup(backup);
  data[SETTINGS] = data[SETTINGS].filter((row) => !isLocalSetting(row.key));
  // Throws on invalid settings, which would stop every page from loading.
  parseSettings(data[SETTINGS] as (typeof schema.settings.$inferSelect)[]);

  const { key, tenantId } = schema.settings;
  const restoredPageIds = new Set(data[getTableName(schema.pages)].map((row) => String(row.id)));
  const survivingLinks = (
    await db
      .select({ id: schema.calendarEvents.id, linkedPageId: schema.calendarEvents.linkedPageId })
      .from(schema.calendarEvents)
      .where(isNotNull(schema.calendarEvents.linkedPageId))
      .all()
  ).filter((row): row is { id: string; linkedPageId: string } => row.linkedPageId !== null && restoredPageIds.has(row.linkedPageId));

  const inserts = TABLES.flatMap(({ name, table }) =>
    chunkRowsForInsert(data[name]).map((chunk) => db.insert(table).values(chunk)),
  );
  // Deleting pages triggers ON DELETE SET NULL on calendarEvents.linkedPageId; restore links whose page survived.
  const restoreEventLinks = survivingLinks.map(({ id, linkedPageId }) =>
    db.update(schema.calendarEvents).set({ linkedPageId }).where(eq(schema.calendarEvents.id, id)),
  );
  await replaceContent(db, [
    db.delete(schema.settings).where(and(eq(tenantId, schema.OWNER_TENANT), ne(key, SEEDED_KEY), notLike(key, `${AI_PREFIX}%`), notLike(key, `${INTEGRATION_PREFIX}%`))),
    ...inserts,
    ...restoreEventLinks,
  ]);
}

/** Deletes all content and settings, including saved AI keys and calendar links. */
export async function clearAllData() {
  const db = await getOwnerDb();
  assertCurrentSchema(await db.all(COLUMNS_QUERY));
  const { key, tenantId } = schema.settings;
  await replaceContent(db, [
    db.delete(schema.calendarEvents),
    db.delete(schema.pullRequests),
    db.delete(schema.settings).where(and(eq(tenantId, schema.OWNER_TENANT), ne(key, SEEDED_KEY))),
  ]);
}
