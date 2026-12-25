import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PROJECT_ROOT } from "../shared/project.js";
import { SetupError } from "../shared/setup-error.js";
import { dataDirectory, eraseDeleted, openDatabase } from "./connection.js";
import { consentEvents, dailyData, goals, sources } from "./schema.js";

const mode = (path: string) => statSync(path).mode & 0o777;

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "stayhealthy-db-"));
});
afterEach(() => {
  rmSync(root, { recursive: true });
});

describe("openDatabase", () => {
  it("creates private files, uses WAL and waits for locks", () => {
    const directory = join(root, "data");
    const db = openDatabase(directory);
    db.insert(consentEvents)
      .values({
        kind: "ai",
        action: "granted",
        textVersion: "1",
        recordedAt: "2026-12-24T00:00:00.000Z",
      })
      .run();

    expect(mode(directory)).toBe(0o700);
    const files = readdirSync(directory);
    expect(files).toContain("stayhealthy.db-wal");
    for (const file of files) expect(mode(join(directory, file))).toBe(0o600);
    expect(db.$client.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(db.$client.pragma("busy_timeout", { simple: true })).toBe(5000);
    db.$client.close();
  });

  it("keeps data when opened again, including while already open", () => {
    const first = openDatabase(root);
    first
      .insert(consentEvents)
      .values({
        kind: "ai",
        action: "granted",
        textVersion: "1",
        recordedAt: "2026-12-24T00:00:00.000Z",
      })
      .run();
    const second = openDatabase(root);

    expect(second.select().from(consentEvents).all()).toHaveLength(1);
    first.$client.close();
    second.$client.close();
  });

  it("refuses a directory other users can read, and leaves it unchanged", () => {
    const shared = join(root, "shared");
    mkdirSync(shared);
    chmodSync(shared, 0o755);

    expect(() => openDatabase(shared)).toThrow(SetupError);
    expect(mode(shared)).toBe(0o755);
    expect(readdirSync(shared)).toEqual([]);
  });
});

/** A database as it was after the first few migrations. */
function databaseAtMigration(data: string, count: number) {
  const old = join(root, "old-migrations");
  cpSync(join(PROJECT_ROOT, "src/db/migrations"), old, { recursive: true });
  const journalFile = join(old, "meta/_journal.json");
  const journal = JSON.parse(readFileSync(journalFile, "utf8"));
  journal.entries = journal.entries.slice(0, count);
  writeFileSync(journalFile, JSON.stringify(journal));
  mkdirSync(data, { mode: 0o700 });
  const db = new Database(join(data, "stayhealthy.db"));
  migrate(drizzle(db), { migrationsFolder: old });
  return db;
}

it("keeps consent and health rows when it adds the advice tables", () => {
  const data = join(root, "data");
  const before = databaseAtMigration(data, 2);
  before.exec(
    "INSERT INTO consent_events VALUES (1, 'ai', 'granted', '1', '2026-12-24'); INSERT INTO daily_data VALUES ('steps', '2026-12-24', 'recorded', '1', 1, '2026-12-24')",
  );
  before.close();

  const db = openDatabase(data);
  expect(db.select().from(consentEvents).all()).toHaveLength(1);
  expect(db.select().from(dailyData).all()).toHaveLength(1);
  expect(
    db.$client.prepare("SELECT count(*) AS n FROM documents_fts").get(),
  ).toEqual({ n: 0 });
  db.$client.close();
});

it("keeps advice when it adds the goal tables", () => {
  const data = join(root, "data");
  const before = databaseAtMigration(data, 3);
  before.exec(
    "INSERT INTO sources (id, name, type, location, added_at, synced_at) VALUES (1, 'mine', 'file', '/none', '2026-12-24', '2026-12-24')",
  );
  before.close();

  const db = openDatabase(data);
  expect(db.select().from(sources).all()).toHaveLength(1);
  expect(db.select().from(goals).all()).toEqual([]);
  db.$client.close();
});

it("leaves no trace of deleted text in the files", () => {
  const db = openDatabase(root);
  const bytes = () =>
    readdirSync(root)
      .map((file) => readFileSync(join(root, file), "latin1"))
      .join("");
  const add = db.$client.prepare(
    "INSERT INTO documents_fts (rowid, title, text) VALUES (?, '', ?)",
  );
  for (let id = 1; id <= 300; id++) {
    add.run(id, id === 150 ? "zebraquux" : `walk ${id}`);
  }
  expect(bytes()).toContain("zebraquux");

  db.$client.exec("DELETE FROM documents_fts WHERE rowid = 150");
  expect(eraseDeleted(db)).toBe(true);
  expect(bytes()).not.toContain("zebraquux");
  db.$client.close();
});

it("explains how to start over when the database is damaged", () => {
  openDatabase(root).$client.close();
  writeFileSync(join(root, "stayhealthy.db"), "not a database".repeat(99));

  expect(() => openDatabase(root)).toThrow(SetupError);
  expect(() => openDatabase(root)).toThrow(/data delete-all/);
});

describe("dataDirectory", () => {
  it("defaults to the home directory and can be overridden", () => {
    expect(dataDirectory({})).toMatch(/\/\.stayhealthy$/);
    expect(dataDirectory({ STAYHEALTHY_HOME: "/x/y" })).toBe("/x/y");
    expect(dataDirectory({ STAYHEALTHY_HOME: "" })).toMatch(/\.stayhealthy$/);
  });

  it("drops a trailing slash, which would hide that it is a link", () => {
    expect(dataDirectory({ STAYHEALTHY_HOME: "/x/y/" })).toBe("/x/y");
  });

  it("rejects a relative override", () => {
    expect(() => dataDirectory({ STAYHEALTHY_HOME: "data" })).toThrow(
      SetupError,
    );
  });
});
