import { and, eq, getTableName, sql, type SQL } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import { getDb, type Db } from "@/db/client";
import { isMissingValue } from "@/db/errors";
import { OWNER_TENANT, tenants } from "@/db/schema";
import { MAX_GUEST_ROWS } from "@/lib/limits";
import { getTenantId, requireOwner } from "@/lib/tenant";
import { GuestEndedError, InvalidInputError } from "./errors";
import { isActiveGuest } from "./guest-lifetime";

type TenantTable = SQLiteTable & { tenantId: SQLiteColumn };

export type Scope = {
  db: Db;
  tenantId: string;
  /** The condition that keeps a query inside the current tenant. Every query on a tenant table needs it. */
  own: (table: TenantTable) => SQL;
};

/** The database together with the current tenant. Services use this and never open the database directly. */
export async function getScope(): Promise<Scope> {
  const tenantId = await getTenantId();
  const db = await getDb();
  if (tenantId !== OWNER_TENANT) {
    const active = await db.select({ id: tenants.id }).from(tenants).where(isActiveGuest(tenantId)).get();
    if (!active) throw new GuestEndedError();
  }
  return { db, tenantId, own: (table) => eq(table.tenantId, tenantId) };
}

/** The database for features guests cannot use: AI chat, its settings, and backups. */
export async function getOwnerDb(): Promise<Db> {
  await requireOwner();
  return getDb();
}

/** Checks that a linked item exists and belongs to the same tenant. Foreign keys alone would accept anyone's. */
export async function assertLinked(
  { db, own }: Scope,
  table: TenantTable & { id: SQLiteColumn },
  id: string | null | undefined,
): Promise<void> {
  if (!id) return;
  const row = await db.select({ id: table.id }).from(table).where(and(own(table), eq(table.id, id))).get();
  if (!row) throw new InvalidInputError("A linked item does not exist", "linkedItemMissing");
}

type InsertOptions = {
  /** The most rows of this table a guest can have. */
  max?: number;
  /** Finds the row that an upsert would update. Updating it needs no room. */
  existing?: SQL;
};

/**
 * Inserts a row for the current tenant, and keeps guests from filling the database. The owner has no limit.
 * The limit is part of the tenant value, so it is checked inside the insert itself. A separate check
 * would let requests that arrive together all pass it. Over the limit the value is NULL, which the column refuses.
 */
export async function insertOwn<T>(
  { tenantId, own }: Scope,
  table: TenantTable,
  insert: (tenantId: string | SQL<string>) => Promise<T>,
  { max = MAX_GUEST_ROWS, existing }: InsertOptions = {},
): Promise<T> {
  if (tenantId === OWNER_TENANT) return insert(tenantId);
  const hasRoom = sql`(SELECT count(*) FROM ${table} WHERE ${own(table)}) < ${max}`;
  const isUpdate = existing ? sql`EXISTS (SELECT 1 FROM ${table} WHERE ${own(table)} AND ${existing})` : sql`0`;
  try {
    return await insert(sql<string>`CASE WHEN ${hasRoom} OR ${isUpdate} THEN ${tenantId} END`);
  } catch (error) {
    if (!isMissingValue(error, `${getTableName(table)}.tenantId`)) throw error;
    throw new InvalidInputError(`Guest users can add up to ${max} of these`, "guestRowLimit", { max });
  }
}
