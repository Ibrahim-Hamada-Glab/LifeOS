# LifeOS Review Guidelines

When reviewing pull requests for LifeOS (Next.js App Router, Drizzle ORM on SQLite/Turso, TypeScript, Tailwind CSS, MCP server), focus on concrete bugs, security flaws, data corruption, and broken invariants rather than stylistic nits.

## Core Architecture Invariants

1. **Multi-tenant guest isolation**
   - Every user-owned table must be scoped by `tenantId` via `getScope()` / `own()` / `insertOwn()` in `src/services/scope.ts`.
   - Only `src/db/client.ts`, `src/services/guests.ts`, and `src/services/scope.ts` may call `getDb()` directly.
   - Any new tenant-scoped table must be added to `GUEST_TABLES` in `src/services/guests.ts` (children before parents) so guest cleanup deletes all rows cleanly.
   - Browser storage (`sessionStorage` / `localStorage`) holding user data must be tenant-scoped and cleared on logout/guest expiry, and must never leak across owner/guest or on `/login`.

2. **SQLite / `@libsql/client` concurrency and atomicity**
   - Multi-statement atomic mutations must use `db.batch([...])` (single synchronous transaction), **never** `db.transaction()`, which deadlocks concurrent local SQLite calls (`SQLITE_BUSY: database is locked`).
   - Migrations in `drizzle/` must stay in sync with `src/db/schema.ts` and preserve backup export/import compatibility in `src/app/api/backup/backup.ts`.

3. **Service layer boundaries**
   - Modules under `src/services/` must not import Next.js runtime modules (`next/*`), because they are shared by the standalone MCP server (`mcp/server.ts`) and API routes.

4. **Localization, RTL, and formatting**
   - Every UI string added to `src/i18n/en/` must have a matching key and interpolation variables in `src/i18n/ar/`, including all 6 Arabic plural forms (`_zero`, `_one`, `_two`, `_few`, `_many`, `_other`) for pluralized keys.
   - Every API error code must be defined in both `src/i18n/en/errors.ts` and `src/i18n/ar/errors.ts`.
   - Use logical CSS spacing/positioning (`ms-`, `me-`, `ps-`, `pe-`, `start-`, `end-`), `dir="auto"` for user-entered text, and `src/i18n/` format helpers instead of direct `Intl.*` or `toLocale*String` calls outside `src/i18n/`.

5. **Security & GitHub Actions hygiene**
   - Never interpolate untrusted GitHub event fields (`github.head_ref`, `github.event.pull_request.title`, comment bodies, etc.) directly inside shell `run:` blocks; pass them through `env:`.
   - Never expose secrets to fork pull requests or non-owner comments on this public repository.
