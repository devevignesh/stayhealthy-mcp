import { rmSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { setUpAdvice } from "../../tests/support/advice.js";
import type { Goal } from "../goal-engine/index.js";
import type { CliIo } from "./io.js";
import { runSource } from "./source.js";

const t = setUpAdvice();

let terminal: { interactive: boolean; answer: string };
let quoting: Pick<Goal, "goalId" | "status">[];
beforeEach(() => {
  quoting = [];
  terminal = { interactive: false, answer: "" };
});

async function run(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    interactive: terminal.interactive,
    ask: async (question) => {
      out.push(question);
      return terminal.answer;
    },
    out: (text) => out.push(text),
    err: (text) => err.push(text),
  };
  const code = await runSource(args, io, {
    advice: t.advice,
    goals: {
      goalsQuoting: (source) => (source === "A" ? (quoting as Goal[]) : []),
    },
    folder: t.folder,
  });
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("source add and list", () => {
  it("adds a file given by relative path and lists it", async () => {
    t.file("walk.md", "Walk after meals.");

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
      t.file("walk.md", "Walk.");
      const result = await run("add", "file", "walk.md", "--url", url);
      expect(result.code).toBe(1);
      expect(t.advice.listSources("cli")).toEqual([]);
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

describe("source sync", () => {
  it("reports each source and fails if one failed", async () => {
    await run("add", "file", t.file("a.md", "Walk."));
    await run("add", "file", t.file("b.md", "Sleep."));
    t.file("a.md", "Walk more.");
    rmSync(`${t.folder}/b.md`);

    const result = await run("sync");

    expect(result.code).toBe(1);
    expect(result.out).toContain(
      "a: 0 added, 1 updated, 0 removed, 0 unchanged",
    );
    expect(result.err).toMatch(/^b: .*could not be read.*stored copy/s);
    expect((await run("sync", "a")).code).toBe(0);
  });

  it("explains an unknown name and an empty list", async () => {
    expect((await run("sync")).out).toContain("No enabled sources");
    const unknown = await run("sync", "nope");
    expect(unknown.code).toBe(1);
    expect(unknown.err).toContain('No source is named "nope"');
    expect((await run("sync", "a", "b")).err).toContain("Usage:");
  });
});

describe("source disable, enable and remove", () => {
  it("disables and enables", async () => {
    t.save("A", { text: "Walk." });
    expect((await run("disable", "A")).code).toBe(0);
    expect((await run("list")).out).toContain("A (disabled)");
    expect((await run("enable", "A")).code).toBe(0);
    expect((await run("list")).out).not.toContain("disabled");
    expect((await run("disable", "nope")).err).toContain("No source is named");
    expect((await run("disable")).err).toContain("Usage:");
  });

  it("removes after typed confirmation", async () => {
    t.save("A", { text: "Walk." }, { text: "Sleep." });
    terminal = { interactive: true, answer: "remove" };
    const { code, out } = await run("remove", "A");
    expect(code).toBe(0);
    expect(out).toContain('"A" and its 2 items');
    expect(t.advice.listSources("cli")).toEqual([]);
  });

  it.each([
    { interactive: true, answer: "" },
    { interactive: true, answer: "yes" },
    { interactive: false, answer: "remove" },
  ])("keeps the source for %j", async (given) => {
    t.save("A", { text: "Walk." });
    terminal = given;
    expect((await run("remove", "A")).code).toBe(1);
    expect(t.advice.listSources("cli")).toHaveLength(1);
  });

  it("lists goals that quote the source before asking", async () => {
    t.save("A", { text: "Walk." });
    terminal = { interactive: true, answer: "" };
    expect((await run("remove", "A")).out).not.toContain("goals quote");
    quoting = [
      { goalId: "3", status: "proposed" },
      { goalId: "2", status: "active" },
    ];
    const { out } = await run("remove", "A");
    expect(out).toContain("3 (proposed), 2 (active)");
    expect(out.indexOf("2 (active)")).toBeLessThan(out.indexOf("Type remove"));
  });

  it("explains an unknown name before asking", async () => {
    terminal = { interactive: true, answer: "remove" };
    const result = await run("remove", "nope");
    expect(result.code).toBe(1);
    expect(result.out).toBe("");
  });
});

describe("AI access", () => {
  const isOn = () => t.advice.listSources("ai").length === 1;

  it("is offered after adding and needs a typed yes", async () => {
    terminal = { interactive: true, answer: "yes" };
    const { code, out } = await run("add", "file", t.file("a.md", "Walk."));
    expect(code).toBe(0);
    expect(out).toContain("sends it to its provider");
    expect(isOn()).toBe(true);
  });

  it.each([
    { interactive: true, answer: "no" },
    { interactive: false, answer: "yes" },
  ])("stays off for %j, and the source is still added", async (given) => {
    terminal = given;
    const { code, out } = await run("add", "file", t.file("a.md", "Walk."));
    expect(code).toBe(0);
    expect(out).toContain("source ai-access");
    expect(isOn()).toBe(false);
    expect(t.advice.listSources("cli")).toHaveLength(1);
  });

  it("turns on after yes, and off without a terminal", async () => {
    t.save("A", { text: "Walk." });
    terminal = { interactive: true, answer: "yes" };
    expect((await run("ai-access", "A", "on")).code).toBe(0);
    expect((await run("list")).out).toContain("AI access: on");
    terminal = { interactive: false, answer: "" };
    expect((await run("ai-access", "A", "off")).code).toBe(0);
    expect(isOn()).toBe(false);
  });

  it.each([
    { interactive: true, answer: "y" },
    { interactive: false, answer: "yes" },
  ])("is not turned on for %j", async (given) => {
    t.save("A", { text: "Walk." });
    terminal = given;
    expect((await run("ai-access", "A", "on")).code).toBe(1);
    expect(isOn()).toBe(false);
  });

  it("explains wrong input", async () => {
    terminal = { interactive: true, answer: "yes" };
    for (const state of ["on", "off"]) {
      const unknown = await run("ai-access", "nope", state);
      expect(unknown.code).toBe(1);
      expect(unknown.err).toContain("No source is named");
      expect(unknown.out).toBe("");
    }
    expect((await run("ai-access", "A", "maybe")).err).toContain("Usage:");
  });
});
