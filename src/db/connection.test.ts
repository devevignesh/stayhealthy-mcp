import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SetupError } from "../shared/setup-error.js";
import { dataDirectory, openDatabase } from "./connection.js";
import { consentEvents } from "./schema.js";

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
