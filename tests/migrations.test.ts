import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createClient, type Client } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyMigrations, shouldInitializeAtRuntime } from "@/db/client";
import * as schema from "@/db/schema";

let folder: string;
let client: Client;

beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), "lifeos-"));
  client = createClient({ url: ":memory:" });
});

afterEach(() => {
  vi.restoreAllMocks();
  client.close();
  rmSync(folder, { recursive: true });
});

function writeMigrations(migrations: string[]) {
  mkdirSync(path.join(folder, "meta"), { recursive: true });
  const entries = migrations.map((sql, idx) => {
    writeFileSync(path.join(folder, `${idx}.sql`), sql);
    return { idx, version: "6", when: idx + 1, tag: String(idx), breakpoints: true };
  });
  writeFileSync(
    path.join(folder, "meta", "_journal.json"),
    JSON.stringify({ version: "7", dialect: "sqlite", entries }),
  );
}

const CREATE = `CREATE TABLE parent (id TEXT PRIMARY KEY);
--> statement-breakpoint
CREATE TABLE child (id TEXT, parentId TEXT REFERENCES parent(id) ON DELETE CASCADE);
--> statement-breakpoint
INSERT INTO parent VALUES ('p');
--> statement-breakpoint
INSERT INTO child VALUES ('c', 'p');`;

it("keeps child rows when a migration rebuilds their parent table", async () => {
  const db = drizzle(client, { schema });
  writeMigrations([CREATE]);
  await applyMigrations(db, folder);
  writeMigrations([
    CREATE,
    `PRAGMA foreign_keys=OFF;
--> statement-breakpoint
CREATE TABLE new_parent (id TEXT PRIMARY KEY, note TEXT);
--> statement-breakpoint
INSERT INTO new_parent (id) SELECT id FROM parent;
--> statement-breakpoint
DROP TABLE parent;
--> statement-breakpoint
ALTER TABLE new_parent RENAME TO parent;`,
  ]);
  await applyMigrations(db, folder);

  expect((await client.execute("SELECT id FROM child")).rows).toMatchObject([{ id: "c" }]);
  expect((await client.execute("PRAGMA foreign_keys")).rows).toMatchObject([{ foreign_keys: 1 }]);
});

it("reports broken links once, after the migration that caused them, and still opens", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const db = drizzle(client, { schema });
  writeMigrations([`${CREATE}\n--> statement-breakpoint\nDELETE FROM parent;`]);

  await applyMigrations(db, folder);
  expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/broken links.*child/));
  expect((await client.execute("PRAGMA foreign_keys")).rows).toMatchObject([{ foreign_keys: 1 }]);

  await applyMigrations(db, folder);
  expect(warn).toHaveBeenCalledTimes(1);
});

it("initializes local databases at runtime but skips remote ones on Vercel unless opted in", () => {
  expect(shouldInitializeAtRuntime("file", {})).toBe(true);
  expect(shouldInitializeAtRuntime("https", {})).toBe(true);
  expect(shouldInitializeAtRuntime("https", { VERCEL: "1" })).toBe(false);
  expect(shouldInitializeAtRuntime("https", { VERCEL: "1", LIFEOS_MIGRATE_ON_START: "1" })).toBe(true);
});
