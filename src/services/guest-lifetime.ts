import { and, eq, gt, isNull, lte, ne, or } from "drizzle-orm";
import { OWNER_TENANT, tenants } from "@/db/schema";

/**
 * Browsers report a refresh and a closed tab in the same way. So a closed guest stays usable for
 * a moment, and the refreshed page or another open tab clears the mark again.
 */
export const CLOSED_GRACE_MS = 5 * 60_000;
/** Ends guests whose browser never reported the closed tab, such as after a crash. */
export const MAX_SILENCE_MS = 24 * 60 * 60_000;

const before = (milliseconds: number) => new Date(Date.now() - milliseconds).toISOString();

const active = () =>
  and(
    ne(tenants.id, OWNER_TENANT),
    or(isNull(tenants.closedAt), gt(tenants.closedAt, before(CLOSED_GRACE_MS))),
    gt(tenants.lastSeenAt, before(MAX_SILENCE_MS)),
  );

export const isActiveGuest = (id?: string) => and(active(), id === undefined ? undefined : eq(tenants.id, id));

export const isEndedGuest = () =>
  and(
    ne(tenants.id, OWNER_TENANT),
    or(lte(tenants.closedAt, before(CLOSED_GRACE_MS)), lte(tenants.lastSeenAt, before(MAX_SILENCE_MS))),
  );
