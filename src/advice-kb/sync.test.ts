import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { expect, it } from "vitest";
import { setUpAdvice } from "../../tests/support/advice.js";
import { documentGroups, documents, sources } from "../db/schema.js";

const t = setUpAdvice();
const json = (name: string, items: Record<string, string>) =>
  t.file(
    name,
    JSON.stringify({
      format: "stayhealthy-advice",
      version: 1,
      items: Object.entries(items).map(([id, text]) => ({
        id,
        documents: [text],
      })),
    }),
  );
const stored = () => ({
  groups: t.db.select().from(documentGroups).all(),
  documents: t.db.select().from(documents).all(),
});
const found = (text: string) => t.advice.search({ text }, "cli").items.length;
const bytes = () =>
  readdirSync(join(t.folder, "data"))
    .map((name) => readFileSync(join(t.folder, "data", name), "latin1"))
    .join("");

it("changes nothing but the sync time for an unchanged file", () => {
  t.advice.addFile({ path: json("tips.json", { a: "Walk.", b: "Sleep." }) });
  const before = stored();
  t.now = new Date("2026-12-25T10:00:00Z");

  for (let round = 0; round < 2; round++) {
    expect(t.advice.sync()).toMatchObject({
      ok: true,
      value: {
        sources: [
          {
            name: "tips",
            result: {
              value: { added: 0, updated: 0, unchanged: 2, removed: 0 },
            },
          },
        ],
      },
    });
  }
  expect(stored()).toEqual(before);
  expect(t.advice.listSources("cli")[0]?.syncedAt).toBe(
    "2026-12-25T10:00:00.000Z",
  );
});

it("updates, adds and deletes entries, and keeps their IDs", () => {
  t.advice.addFile({
    path: json("tips.json", { a: "zebraquux", b: "yakfoobar" }),
  });
  const id =
    t.advice.search({ text: "zebraquux" }, "cli").items[0]?.adviceId ?? "";
  json("tips.json", { a: "Walk daily.", c: "Eat well." });

  expect(t.advice.sync("tips")).toMatchObject({
    value: {
      erased: true,
      sources: [
        {
          result: {
            value: { added: 1, updated: 1, unchanged: 0, removed: 1 },
          },
        },
      ],
    },
  });

  expect(t.advice.get(id, "cli")?.text).toBe("Walk daily.");
  expect([found("zebraquux"), found("yakfoobar")]).toEqual([0, 0]);
  expect([found("daily"), found("eat")]).toEqual([1, 1]);
  expect(bytes()).not.toMatch(/zebraquux|yakfoobar/);
});

it("keeps the stored copy and goes on when one file is missing or invalid", () => {
  const missing = t.file("missing.md", "Walk missing.");
  t.advice.addFile({ path: missing });
  t.advice.addFile({ path: json("invalid.json", { a: "Walk invalid." }) });
  t.advice.addFile({ path: t.file("valid.md", "old") });
  rmSync(missing);
  t.file("invalid.json", "{");
  t.file("valid.md", "Walk valid.");

  expect(t.advice.sync()).toMatchObject({
    value: {
      sources: [
        { name: "invalid", result: { error: { code: "invalid_format" } } },
        { name: "missing", result: { error: { code: "file_unreadable" } } },
        { name: "valid", result: { value: { updated: 1 } } },
      ],
    },
  });
  expect(found("walk")).toBe(3);
});

it("skips disabled sources unless named, and reports unknown names", () => {
  t.advice.addFile({ path: t.file("walk.md", "Walk.") });
  t.db.update(sources).set({ enabled: false }).run();

  expect(t.advice.sync()).toMatchObject({ value: { sources: [] } });
  expect(t.advice.sync("walk")).toMatchObject({
    value: { sources: [{ name: "walk", result: { ok: true } }] },
  });
  expect(t.advice.sync("nope")).toMatchObject({
    error: { code: "source_not_found" },
  });
});

it("says when another program keeps old text in the log", () => {
  t.advice.addFile({ path: t.file("walk.md", "zebraquux") });
  const reader = new Database(join(t.folder, "data", "stayhealthy.db"));
  reader.exec("BEGIN; SELECT count(*) FROM documents");
  reader.prepare("SELECT count(*) FROM documents").get();
  t.db.$client.pragma("busy_timeout = 10");
  t.file("walk.md", "Walk.");

  expect(t.advice.sync()).toMatchObject({ value: { erased: false } });
  reader.exec("COMMIT");
  reader.close();
});
