import { describe, expect, it } from "vitest";
import { setUpAdvice } from "../../tests/support/advice.js";

const t = setUpAdvice();
const texts = (query: Parameters<typeof t.advice.search>[0]) =>
  t.advice.search(query, "cli").items.map((item) => item.text);

describe("search", () => {
  it("finds sources that disagree, each with its own origin", () => {
    t.save("Doctor A", {
      text: "Walk 7000 steps a day.",
      title: "Steps",
      author: "A",
      url: "https://example.com/a",
      publishedAt: "2026-05-01",
    });
    t.save("Coach B", { text: "Walk 12000 steps a day." });
    t.save("Sleep C", { text: "Sleep eight hours." });

    const results = t.advice.search({ text: "walking steps" }, "cli");

    expect(results.items).toHaveLength(2);
    expect(results.items).toContainEqual({
      adviceId: expect.stringMatching(/^\d+$/),
      source: "Doctor A",
      sourceType: "file",
      title: "Steps",
      author: "A",
      url: "https://example.com/a",
      publishedAt: "2026-05-01",
      attribution: "user_supplied",
      text: "Walk 7000 steps a day.",
      truncated: false,
      topics: ["walking"],
      ageMentions: [],
      clinicalTerms: [],
    });
    expect(results.matchesBySource).toEqual([
      { source: "Coach B", matches: 1 },
      { source: "Doctor A", matches: 1 },
    ]);
  });

  it("uses the source's author and link when an item has none", () => {
    const path = t.file("walk.md", "Walk.");
    t.advice.addFile({ path, author: "A", url: "https://example.com/" });
    expect(t.advice.search({}, "cli").items[0]).toMatchObject({
      author: "A",
      url: "https://example.com/",
    });
  });

  it("puts the best match first, then newest, then undated", () => {
    t.save(
      "S",
      { text: "walk", publishedAt: null },
      { text: "walk", publishedAt: "2026-05-01T23:00:00-05:00" },
      { text: "walk", publishedAt: "2026-05-02" },
      { text: "walk walk walk", publishedAt: "2020-01-01" },
    );
    const dates = t.advice
      .search({ text: "walk" }, "cli")
      .items.map((item) => item.publishedAt);
    expect(dates).toEqual([
      "2020-01-01",
      "2026-05-01T23:00:00-05:00",
      "2026-05-02",
      null,
    ]);
  });

  it("limits results but still counts every match", () => {
    t.save("Big", ...Array.from({ length: 30 }, () => ({ text: "walk" })));
    t.save("Small", { text: "walk, and other things in a longer text" });

    expect(texts({ text: "walk" })).toHaveLength(10);
    expect(texts({ text: "walk", limit: 100 })).toHaveLength(25);
    expect(t.advice.search({ text: "walk" }, "cli").matchesBySource).toEqual([
      { source: "Big", matches: 30 },
      { source: "Small", matches: 1 },
    ]);
  });

  it("narrows to the named sources and reports unknown ones", () => {
    t.save("A", { text: "walk a" });
    t.save("B", { text: "walk b" });
    t.save("C", { text: "walk c" });
    expect(texts({ text: "walk", sources: ["A", "C"] }).sort()).toEqual([
      "walk a",
      "walk c",
    ]);
    const unknown = t.advice.search({ sources: ["Nope"] }, "cli");
    expect(unknown.items).toEqual([]);
    expect(unknown.unknownSources).toEqual(["Nope"]);
  });

  it.each([
    '"',
    'walk"',
    "title:walk",
    "walk*",
    "-walk",
    "NEAR(walk, 2)",
    "walk\0",
    "^walk",
    "don't walk",
    "';--",
  ])("treats %j as plain words", (text) => {
    t.save("S", { text: "sleep" });
    expect(texts({ text })).toEqual([]);
  });

  it("falls back to items with some of the words, most words first", () => {
    t.save(
      "S",
      { text: "dinner dinner dinner" },
      {
        text: "A long note about many other things, and a walk before dinner.",
      },
      { text: "breathe" },
    );
    const results = t.advice.search({ text: "walking dinner naps" }, "cli");
    expect(results.matchedAllWords).toBe(false);
    expect(results.items.map(({ text }) => text)).toEqual([
      "A long note about many other things, and a walk before dinner.",
      "dinner dinner dinner",
    ]);
    expect(results.matchesBySource).toEqual([{ source: "S", matches: 2 }]);
  });

  it("returns only items with every word when there are any", () => {
    t.save("S", { text: "walk after dinner" }, { text: "walk" });
    const results = t.advice.search({ text: "walk dinner" }, "cli");
    expect(results.matchedAllWords).toBe(true);
    expect(results.items).toHaveLength(1);
  });

  it("ignores common words such as those in a question", () => {
    t.save("S", { text: "Walk daily." }, { text: "How much should I pay?" });
    expect(texts({ text: "How much should I walk?" })).toEqual(["Walk daily."]);
    expect(texts({ text: "how much" })).toEqual(["How much should I pay?"]);
  });

  it("handles a query with very many words", () => {
    t.save("S", { text: "walk" });
    const text = Array.from({ length: 2000 }, (_, i) => `w${i}`).join(" ");
    expect(texts({ text: `${text} walk` })).toEqual(["walk"]);
  });

  it("applies filters and access to partial matches too", () => {
    t.save("A", { text: "walk" });
    t.save("B", { text: "dinner" });
    expect(texts({ text: "walk dinner", sources: ["B"] })).toEqual(["dinner"]);
    expect(t.advice.search({ text: "walk dinner" }, "ai").items).toEqual([]);
  });

  it("finds nothing for text without words", () => {
    t.save("S", { text: "walk" });
    expect(texts({ text: "?!" })).toEqual([]);
    expect(texts({ text: "  " })).toEqual(["walk"]);
  });

  it("finds words in other languages and in titles", () => {
    t.save("S", { text: "Caminar después de comer", title: "Paseo" });
    expect(texts({ text: "despues" })).toHaveLength(1);
    expect(texts({ text: "paseo caminar" })).toHaveLength(1);
  });
});

describe("long items", () => {
  const filler = "Unrelated sentence about nothing. ".repeat(150);

  it("returns 4,000 characters in full and marks longer excerpts", () => {
    t.save("S", { text: "walk ".repeat(800) });
    expect(t.advice.search({ text: "walk" }, "cli").items[0]?.truncated).toBe(
      false,
    );

    t.save("L", { text: `${filler}Zebra stripes help.\n${filler}` });
    const [item] = t.advice.search({ text: "zebra" }, "cli").items;
    expect(item?.truncated).toBe(true);
    expect(item?.text).toContain("Zebra stripes help.");
    expect(item?.text.length).toBeLessThan(1000);
  });

  it("starts at the beginning without search text", () => {
    t.save("L", { text: `Opening line. ${filler}` });
    const [item] = t.advice.search({}, "cli").items;
    expect(item?.truncated).toBe(true);
    expect(item?.text).toMatch(/^Opening line\..*…$/s);
  });

  it("limits an excerpt made of one very long word", () => {
    t.save("L", { text: "é".repeat(20_000) });
    const [item] = t.advice.search({ text: "e".repeat(20_000) }, "cli").items;
    expect(item?.truncated).toBe(true);
    expect(item?.text.length).toBeLessThanOrEqual(4001);
  });

  it("gives the full text by ID", () => {
    const text = `${filler}end`;
    t.save("L", {
      documents: [
        { externalId: null, text: "one" },
        { externalId: null, text },
      ],
      text: "",
    });
    const id = t.advice.search({}, "cli").items[0]?.adviceId ?? "";
    expect(t.advice.get(id, "cli")).toMatchObject({
      text: `one\n\n${text}`,
      truncated: false,
    });
    for (const bad of ["999", "", "1e0", "1.0", " 1", "x", "9".repeat(30)]) {
      expect(t.advice.get(bad, "cli")).toBeNull();
    }
  });
});
