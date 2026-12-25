import { getTableColumns, is, ne } from "drizzle-orm";
import { SQLiteTable } from "drizzle-orm/sqlite-core";
import { z } from "zod";
import { getDb, type Db } from "@/db/client";
import * as schema from "@/db/schema";
import { getSettings } from "@/services/settings";
import { colorSchema, dateSchema, tagsSchema } from "@/services/validation";

const BACKUP_VERSION = 1;
/** Keeps each insert well below SQLite's limit on bound values. */
const INSERT_CHUNK = 500;
/** Marker written by src/db/seed.ts. Without it, starter data is added again on the next start. */
const SEEDED_KEY = "seededAt";

type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

// Read from the schema, so new tables and columns are backed up without changes here.
const TABLES = Object.entries<unknown>(schema).filter((entry): entry is [string, SQLiteTable] =>
  is(entry[1], SQLiteTable),
);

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

function rowSchema(table: SQLiteTable) {
  const fields = Object.entries(getTableColumns(table)).map(([name, column]) => {
    const type = column.enumValues?.length ? z.enum(column.enumValues) : TYPES[column.dataType];
    if (!type) throw new Error(`Backup does not support the column type of ${name}`);
    const value = FORMATS[name] ?? type;
    const nullable = column.notNull ? value : value.nullable();
    return [name, column.notNull && !column.hasDefault ? nullable : nullable.optional()] as const;
  });
  return z.strictObject(Object.fromEntries(fields));
}

export const backupSchema = z.strictObject({
  app: z.literal("lifeos"),
  version: z.literal(BACKUP_VERSION),
  exportedAt: z.iso.datetime(),
  data: z.strictObject(Object.fromEntries(TABLES.map(([name, table]) => [name, z.array(rowSchema(table))]))),
});

export function exportBackup() {
  // One transaction, so a write by another process cannot land between two tables.
  const data = getDb().transaction((tx) =>
    Object.fromEntries(TABLES.map(([name, table]) => [name, tx.select().from(table).all()])),
  );
  return { app: "lifeos", version: BACKUP_VERSION, exportedAt: new Date().toISOString(), data };
}

function deleteEverything(tx: Transaction) {
  // Links are checked when the transaction commits, so table and row order do not matter.
  tx.run("PRAGMA defer_foreign_keys = ON");
  for (const [, table] of TABLES) {
    if (table === schema.settings) tx.delete(schema.settings).where(ne(schema.settings.key, SEEDED_KEY)).run();
    else tx.delete(table).run();
  }
}

/** Replaces everything with the backup. On any error the current data stays as it was. */
export function importBackup({ data }: z.infer<typeof backupSchema>) {
  getDb().transaction(
    (tx) => {
      deleteEverything(tx);
      for (const [name, table] of TABLES) {
        const rows =
          table === schema.settings ? data[name].filter((row) => row.key !== SEEDED_KEY) : data[name];
        for (let start = 0; start < rows.length; start += INSERT_CHUNK) {
          tx.insert(table).values(rows.slice(start, start + INSERT_CHUNK)).run();
        }
      }
      getSettings(); // Throws on invalid settings, which would stop every page from loading.
    },
    { behavior: "immediate" },
  );
}

/** Deletes all content and settings. */
export function clearAllData() {
  getDb().transaction(deleteEverything, { behavior: "immediate" });
}
