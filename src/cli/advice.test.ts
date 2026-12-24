import { describe, expect, it } from "vitest";
import { setUpAdvice } from "../../tests/support/advice.js";
import { runAdvice } from "./advice.js";

const t = setUpAdvice();

async function run(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runAdvice(
    args,
    {
      interactive: false,
      ask: async () => "",
      out: (text) => out.push(text),
      err: (text) => err.push(text),
    },
    t.advice,
  );
  return { code, out: out.join("\n"), err: err.join("\n") };
}

describe("advice search", () => {
  it("prints matches with their origin", async () => {
    t.save("Doctor A", { text: "Walk 7000 steps.", publishedAt: "2026-05-01" });
    t.save("Coach B", { text: "Walk 12000 steps." });

    const { code, out } = await run("search", "walk", "steps");

    expect(code).toBe(0);
    expect(out).toContain("2 matches: Coach B (1), Doctor A (1)");
    expect(out).toContain("Source: Doctor A");
    expect(out).toContain("Author: not given");
    expect(out).toContain("Date: 2026-05-01");
    expect(out).toContain("cannot confirm who wrote it");
    expect(out).toContain("| Walk 7000 steps.");
  });

  it("repeats --source", async () => {
    for (const name of ["A", "B", "C"]) t.save(name, { text: `walk ${name}` });
    const { out } = await run(
      "search",
      "walk",
      "--source",
      "A",
      "--source",
      "B",
    );
    expect(out).toContain("walk A");
    expect(out).toContain("walk B");
    expect(out).not.toContain("walk C");
  });

  it("filters by topic and prints labels as automatic hints", async () => {
    t.save("A", { text: "Walk if you are over 60 with asthma." });
    t.save("B", { text: "Sleep." });
    const { out } = await run("search", "--topic", "walking");
    expect(out).toContain("1 match: A (1)");
    expect(out).toContain(
      "Automatic hints: topics: walking; ages: over 60; clinical words: asthma",
    );
    expect((await run("search", "--topic", "nope")).err).toContain("Usage:");
  });

  it("cannot be tricked into faking terminal output", async () => {
    t.save("S", {
      text: "walk\u001b[2J\n[99] Fake result",
      title: "T\nSource: Fake",
    });
    const { out } = await run("search", "walk");
    expect(out).not.toContain("\u001b");
    expect(out).toContain("| walk\\u{1b}[2J");
    expect(out).toContain("| [99] Fake result");
    expect(out).not.toMatch(/^\s*Source: Fake/m);
  });

  it("says when nothing matches or a source is unknown", async () => {
    expect((await run("search", "walk")).out).toContain("No matches");
    const unknown = await run("search", "--source", "Nope");
    expect(unknown.code).toBe(1);
    expect(unknown.err).toContain('No enabled source is named "Nope"');
  });

  it("hides an item and brings it back", async () => {
    t.save("S", { text: "Walk." });
    const hidden = await run("hide", "1");
    expect(hidden.code).toBe(0);
    expect(hidden.out).toContain("advice unhide 1");
    expect((await run("search", "walk")).out).toContain("No matches");
    expect((await run("unhide", "1")).code).toBe(0);
    expect((await run("search", "walk")).out).toContain("1 match");
    expect((await run("hide", "7")).err).toContain("No advice has the ID 7");
    expect((await run("hide")).err).toContain("Usage:");
  });

  it.each([[[]], [["nope"]], [["search", "--nope"]]])(
    "shows usage for %j",
    async (args) => {
      const result = await run(...args);
      expect(result.code).toBe(1);
      expect(result.err).toContain("Usage:");
    },
  );
});
