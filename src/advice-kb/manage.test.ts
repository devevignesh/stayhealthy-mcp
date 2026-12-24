import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { setUpAdvice } from "../../tests/support/advice.js";
import {
  documentGroups,
  documentLabels,
  documents,
  sources,
} from "../db/schema.js";

const t = setUpAdvice();
const found = () =>
  t.advice.search({ text: "walk" }, "cli").items.map((i) => i.text);
const bytes = () =>
  readdirSync(join(t.folder, "data"))
    .map((name) => readFileSync(join(t.folder, "data", name), "latin1"))
    .join("");

it("leaves a disabled source out of every read until it is enabled", () => {
  t.save("A", { text: "Walk A." });
  t.save("B", { text: "Walk B." });
  const id =
    t.advice.search({ sources: ["A"] }, "cli").items[0]?.adviceId ?? "";

  expect(t.advice.setEnabled("A", false).ok).toBe(true);
  expect(found()).toEqual(["Walk B."]);
  expect(t.advice.get(id, "cli")).toBeNull();
  expect(t.advice.search({ sources: ["A"] }, "cli")).toMatchObject({
    items: [],
    unknownSources: ["A"],
  });
  expect(t.advice.listSources("cli")[0]).toMatchObject({
    enabled: false,
    items: 1,
  });

  t.advice.setEnabled("A", true);
  expect(found()).toHaveLength(2);
  expect(t.advice.setEnabled("nope", true)).toMatchObject({
    error: { code: "source_not_found" },
  });
});

it("keeps an item hidden after a sync changes it", () => {
  const path = t.file("walk.md", "Walk.");
  t.advice.addFile({ path });
  const id = t.advice.search({}, "cli").items[0]?.adviceId ?? "";

  expect(t.advice.setHidden(id, true)).toBe(true);
  t.file("walk.md", "Walk more.");
  t.advice.sync();
  expect(found()).toEqual([]);
  expect(t.advice.get(id, "cli")).toBeNull();
  expect(t.advice.search({}, "cli").matchesBySource).toEqual([]);
  expect(t.advice.listSources("cli")[0]?.hidden).toEqual([id]);

  expect(t.advice.setHidden(id, false)).toBe(true);
  expect(found()).toEqual(["Walk more."]);
  expect(t.advice.setHidden("999", true)).toBe(false);
  expect(t.advice.setHidden("x", true)).toBe(false);
});

it("removes a source with every trace of its text", () => {
  t.save("Keep", { text: "Walk on." });
  t.save(
    "Secretname",
    { text: "Walk zebraquux.", title: "yakfoobar" },
    { text: "Walk again." },
  );
  expect(bytes()).toContain("zebraquux");

  expect(t.advice.remove("Secretname")).toEqual({
    ok: true,
    value: { items: 2, erased: true },
  });

  expect(bytes()).not.toMatch(/zebraquux|yakfoobar|Secretname/);
  expect(found()).toEqual(["Walk on."]);
  expect(t.advice.search({ text: "again" }, "cli").items).toEqual([]);
  for (const table of [sources, documentGroups, documents, documentLabels]) {
    expect(t.db.select().from(table).all()).toHaveLength(1);
  }
  expect(t.advice.remove("Secretname").ok).toBe(false);
});

it("never gives a removed item's ID to a new one", () => {
  t.save("A", { text: "Walk." });
  const id = t.advice.search({}, "cli").items[0]?.adviceId ?? "";
  t.advice.remove("A");
  t.save("A", { text: "Walk." });
  expect(t.advice.get(id, "cli")).toBeNull();
});
