import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AppDatabase, openDatabase } from "../db/connection.js";
import { documentGroups, documents, sources } from "../db/schema.js";
import { openAdviceBase } from "./index.js";

let folder: string;
let db: AppDatabase;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "stayhealthy-"));
  db = openDatabase(join(folder, "data"));
});
afterEach(() => {
  db.$client.close();
  rmSync(folder, { recursive: true });
});

const base = () => openAdviceBase(db, () => new Date("2026-12-24T10:00:00Z"));
const file = (name: string, content: string | Buffer) => {
  const path = join(folder, name);
  writeFileSync(path, content);
  return path;
};

describe("text files", () => {
  it.each(["walk.md", "walk.TXT"])("stores %s exactly as written", (name) => {
    const text = "\uFEFF# Walk\r\n\r\n  After *meals*. 🚶\u001b[31m\n\n";
    const path = file(name, text);

    const added = base().addFile({ path, author: "A. Writer" });

    expect(added).toMatchObject({ ok: true, value: { name: "walk" } });
    expect(db.select().from(documents).get()?.text).toBe(text);
    expect(db.select().from(documentGroups).get()).toMatchObject({
      attribution: "user_supplied",
      title: null,
      author: null,
    });
    expect(base().listSources("cli")).toEqual([
      {
        name: "walk",
        type: "file",
        author: "A. Writer",
        url: null,
        location: path,
        items: 1,
        hidden: [],
        topics: ["walking", "nutrition"],
        syncedAt: "2026-12-24T10:00:00.000Z",
        enabled: true,
        aiAccess: false,
      },
    ]);
  });

  it.each<[string, (path: string) => void, string]>([
    ["a.md", (path) => mkdirSync(path), "unsupported_file"],
    ["b.md", (path) => execFileSync("mkfifo", [path]), "unsupported_file"],
    ["c.pdf", (path) => writeFileSync(path, "text"), "unsupported_file"],
    [
      "d.md",
      (path) => writeFileSync(path, Buffer.from([0x68, 0xff])),
      "unsupported_file",
    ],
    [
      "e.md",
      (path) => writeFileSync(path, Buffer.alloc(10 * 1024 * 1024 + 1, "a")),
      "unsupported_file",
    ],
    [
      "f.md",
      (path) => writeFileSync(path, "a".repeat(50_001)),
      "item_too_large",
    ],
    ["g.md", (path) => writeFileSync(path, " \n"), "invalid_format"],
    ["h.md", () => {}, "file_unreadable"],
    ["i\nj.md", (path) => writeFileSync(path, "text"), "invalid_name"],
  ])("refuses %j and saves nothing", (name, create, code) => {
    const path = join(folder, name);
    create(path);
    expect(base().addFile({ path })).toMatchObject({ error: { code } });
    expect(db.select().from(sources).all()).toEqual([]);
  });

  it("accepts an item of exactly 50,000 characters", () => {
    const path = file("long.md", "a".repeat(50_000));
    expect(base().addFile({ path }).ok).toBe(true);
  });

  it("refuses a used name and keeps the first source", () => {
    const path = file("walk.md", "first");
    base().addFile({ path });
    expect(base().addFile({ path })).toMatchObject({
      error: { code: "name_taken" },
    });
    expect(base().addFile({ path, name: "Walk 2" }).ok).toBe(true);
    expect(db.select().from(documents).all()).toHaveLength(2);
  });
});

describe("JSON files", () => {
  const json = (...items: object[]) =>
    file(
      "tips.json",
      JSON.stringify({ format: "stayhealthy-advice", version: 1, items }),
    );

  it("imports every entry", () => {
    const path = json(
      { id: "a", documents: ["Walk first.", "Then rest."] },
      { id: "b", documents: ["Sleep."] },
    );
    expect(base().addFile({ path })).toMatchObject({
      value: { name: "tips", counts: { added: 2 } },
    });
    expect(base().search({ text: "rest" }, "cli").items[0]?.text).toBe(
      "Walk first.\n\nThen rest.",
    );
  });

  it.each([
    [{ id: "b", documents: [] }, "invalid_format"],
    [{ id: "b", documents: ["a".repeat(50_001)] }, "item_too_large"],
  ])("saves nothing when one entry is wrong", (bad, code) => {
    const path = json({ id: "a", documents: ["Walk."] }, bad);
    const added = base().addFile({ path });
    expect(added).toMatchObject({
      error: { code, message: expect.stringContaining('"b"') },
    });
    expect(db.select().from(sources).all()).toEqual([]);
    expect(db.select().from(documents).all()).toEqual([]);
  });
});
