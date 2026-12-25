import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterEach, beforeEach, expect, it } from "vitest";
import { applyMigrations } from "@/db/client";
import * as schema from "@/db/schema";

let folder: string;
let sqlite: Database.Database;

beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), "lifeos-"));
  sqlite = new Database(":memory:");
});

afterEach(() => {
  sqlite.close();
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

it("keeps child rows when a migration rebuilds their parent table", () => {
  const db = drizzle(sqlite, { schema });
  writeMigrations([CREATE]);
  applyMigrations(db, folder);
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
  applyMigrations(db, folder);

  expect(sqlite.prepare("SELECT id FROM child").all()).toEqual([{ id: "c" }]);
  expect(sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
});

it("fails when a migration leaves broken links", () => {
  writeMigrations([`${CREATE}\n--> statement-breakpoint\nDELETE FROM parent;`]);
  expect(() => applyMigrations(drizzle(sqlite, { schema }), folder)).toThrow(/broken links.*child/);
});
