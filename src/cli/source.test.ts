import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AdviceBase, openAdviceBase } from "../advice-kb/index.js";
import { type AppDatabase, openDatabase } from "../db/connection.js";
import type { CliIo } from "./io.js";
import { runSource } from "./source.js";

let folder: string;
let db: AppDatabase;
let advice: AdviceBase;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "stayhealthy-"));
  db = openDatabase(join(folder, "data"));
  advice = openAdviceBase(db, () => new Date("2026-12-24T10:00:00Z"));
});
afterEach(() => {
  db.$client.close();
  rmSync(folder, { recursive: true });
});

async function run(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    interactive: false,
    ask: async () => "",
    out: (text) => out.push(text),
    err: (text) => err.push(text),
  };
  const code = await runSource(args, io, advice, folder);
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("source add and list", () => {
  it("adds a file given by relative path and lists it", async () => {
    writeFileSync(join(folder, "walk.md"), "Walk after meals.");

    const added = await run("add", "file", "walk.md", "--name", "My notes");
    expect(added).toMatchObject({ code: 0, err: "" });
    expect(added.out).toContain('Added "My notes" with 1 item.');

    const { out } = await run("list");
    expect(out).toContain("My notes\n");
    expect(out).toContain("Author: not given");
    expect(out).toContain("AI access: off");
  });

  it("explains an empty list", async () => {
    expect((await run("list")).out).toContain("No sources yet");
  });

  it("reports a refused file", async () => {
    const result = await run("add", "file", "missing.md");
    expect(result.code).toBe(1);
    expect(result.err).toContain("could not be read");
  });

  it.each(["javascript:alert(1)", "example.com"])(
    "refuses %s as a link",
    async (url) => {
      writeFileSync(join(folder, "walk.md"), "Walk.");
      const result = await run("add", "file", "walk.md", "--url", url);
      expect(result.code).toBe(1);
      expect(advice.listSources()).toEqual([]);
    },
  );

  it.each([
    [[]],
    [["add"]],
    [["add", "file"]],
    [["add", "x", "walk.md"]],
    [["add", "file", "a.md", "b.md"]],
    [["add", "file", "a.md", "--nope"]],
    [["list", "extra"]],
  ])("shows usage for %j", async (args) => {
    const result = await run(...args);
    expect(result.code).toBe(1);
    expect(result.err).toContain("Usage:");
  });
});
