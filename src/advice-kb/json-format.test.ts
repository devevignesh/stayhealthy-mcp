import { describe, expect, it } from "vitest";
import { parseAdviceJson } from "./json-format.js";

const item = { id: "walk-1", documents: ["First.", "Second."] };
const parse = (items: unknown, rest: object = {}) =>
  parseAdviceJson(
    JSON.stringify({
      format: "stayhealthy-advice",
      version: 1,
      items,
      ...rest,
    }),
  );

describe("stayhealthy-advice JSON", () => {
  it("keeps every field and the order of documents", () => {
    const full = {
      ...item,
      author: "A",
      title: "T",
      url: "https://example.com/w",
      published_at: "2026-05-01",
    };
    expect(parse([full, { id: "2", documents: ["Only."] }])).toEqual({
      ok: true,
      value: [
        {
          externalId: "walk-1",
          title: "T",
          author: "A",
          url: "https://example.com/w",
          publishedAt: "2026-05-01",
          attribution: "user_supplied",
          documents: [
            { externalId: null, text: "First." },
            { externalId: null, text: "Second." },
          ],
        },
        {
          externalId: "2",
          title: null,
          author: null,
          url: null,
          publishedAt: null,
          attribution: "user_supplied",
          documents: [{ externalId: null, text: "Only." }],
        },
      ],
    });
  });

  it("accepts a byte order mark and a time with an offset", () => {
    const text = JSON.stringify({
      format: "stayhealthy-advice",
      version: 1,
      items: [{ ...item, published_at: "2026-05-01T10:00:00+02:00" }],
    });
    expect(parseAdviceJson(`\uFEFF${text}`).ok).toBe(true);
  });

  it.each<[string, unknown, RegExp]>([
    ["a missing ID", { documents: ["x"] }, /Item 2.*id/],
    ["no documents", { id: "b", documents: [] }, /Item 2 \("b"\).*documents/],
    ["a blank document", { id: "b", documents: ["x", " "] }, /documents\[1\]/],
    ["a number", { id: "b", documents: [5] }, /documents\[0\]/],
    ["an unsafe link", { ...item, id: "b", url: "javascript:x" }, /"b".*url/],
    ["a bad date", { ...item, id: "b", published_at: "May" }, /published_at/],
    [
      "an impossible date",
      { ...item, id: "b", published_at: "2026-02-30" },
      /published_at/,
    ],
    ["a misspelled field", { ...item, id: "b", autor: "A" }, /autor/],
    ["broken Unicode", { id: "b", documents: ["\ud800"] }, /documents\[0\]/],
    ["a repeated ID", item, /Item 2 \("walk-1"\).*same id as item 1/],
    ["a list", [], /Item 2/],
  ])("refuses %s and names the entry", (_, bad, message) => {
    expect(parse([item, bad])).toMatchObject({
      ok: false,
      error: {
        code: "invalid_format",
        message: expect.stringMatching(message),
      },
    });
  });

  it.each([
    ["not JSON", "{"],
    ["another format", '{"format":"x","version":1,"items":[]}'],
    [
      "a newer version",
      '{"format":"stayhealthy-advice","version":2,"items":[]}',
    ],
    ["no items", '{"format":"stayhealthy-advice","version":1,"items":[]}'],
    ["null", "null"],
  ])("refuses %s", (_, text) => {
    expect(parseAdviceJson(text)).toMatchObject({
      error: { code: "invalid_format" },
    });
  });
});
