import { and, count, eq, type SQL } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import { getDb, type Db } from "@/db/client";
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
  if (!row) throw new InvalidInputError("A linked item does not exist");
}

/** Keeps guests from filling the database. The owner has no limit. */
export async function assertRoom({ db, tenantId, own }: Scope, table: TenantTable, max = MAX_GUEST_ROWS): Promise<void> {
  if (tenantId === OWNER_TENANT) return;
  const used = (await db.select({ value: count() }).from(table).where(own(table)).get())?.value ?? 0;
  if (used >= max) throw new InvalidInputError(`Guest users can add up to ${max} of these`);
}
