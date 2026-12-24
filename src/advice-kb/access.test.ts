import { beforeEach, expect, it } from "vitest";
import { setUpAdvice } from "../../tests/support/advice.js";
import { sourceAccessEvents } from "../db/schema.js";
import { createConsentLog } from "../health-connector/index.js";
import { SOURCE_ACCESS } from "./access.js";

const t = setUpAdvice();
beforeEach(() => {
  t.save("Open", { text: "Walk openly." });
  t.save("Closed", { text: "Walk privately." });
});
const readable = () =>
  t.advice.search({ text: "walk" }, "ai").items.map(({ source }) => source);

it("is off by default and applies to every AI read", () => {
  expect(readable()).toEqual([]);
  t.advice.setAiAccess("Open", true);

  const results = t.advice.search({ text: "walk" }, "ai");
  expect(results.sourcesWithoutAccess).toBe(1);
  expect(results.matchesBySource).toEqual([{ source: "Open", matches: 1 }]);
  expect(JSON.stringify(results)).not.toMatch(/Closed|privately/);
  expect(t.advice.listSources("ai").map(({ name }) => name)).toEqual(["Open"]);
  expect(t.advice.search({ sources: ["Closed"] }, "ai")).toMatchObject({
    items: [],
    unknownSources: ["Closed"],
  });

  const id = (source: string) =>
    t.advice.search({ sources: [source] }, "cli").items[0]?.adviceId ?? "";
  expect(t.advice.get(id("Open"), "ai")?.text).toBe("Walk openly.");
  expect(t.advice.get(id("Closed"), "ai")).toBeNull();
});

it("does not limit the terminal", () => {
  expect(t.advice.search({ text: "walk" }, "cli")).toMatchObject({
    items: [{}, {}],
    sourcesWithoutAccess: 2,
  });
  expect(t.advice.listSources("cli")).toHaveLength(2);
});

it("keeps disabled and hidden advice from AI clients too", () => {
  t.advice.setAiAccess("Open", true);
  t.advice.setEnabled("Open", false);
  expect(readable()).toEqual([]);
  expect(t.advice.listSources("ai")).toEqual([]);
  expect(t.advice.search({}, "ai").sourcesWithoutAccess).toBe(1);
});

it("records each change and turns off at once", () => {
  t.advice.setAiAccess("Open", true);
  t.now = new Date("2026-12-25T10:00:00Z");
  t.advice.setAiAccess("Open", false);

  expect(readable()).toEqual([]);
  expect(t.db.select().from(sourceAccessEvents).all()).toMatchObject([
    {
      action: "granted",
      textVersion: SOURCE_ACCESS.version,
      recordedAt: "2026-12-24T10:00:00.000Z",
    },
    { action: "revoked", recordedAt: "2026-12-25T10:00:00.000Z" },
  ]);
  expect(t.advice.setAiAccess("nope", true)).toMatchObject({
    error: { code: "source_not_found" },
  });
});

it("needs new agreement when the text changes", () => {
  t.advice.setAiAccess("Open", true);
  t.db.update(sourceAccessEvents).set({ textVersion: "older" }).run();
  expect(readable()).toEqual([]);
});

it("is separate from health consent", () => {
  const consent = createConsentLog(t.db, () => t.now);
  consent.grantAi();
  expect(readable()).toEqual([]);
  consent.revokeAi();
  t.advice.setAiAccess("Open", true);
  expect(consent.hasAiConsent()).toBe(false);
  expect(readable()).toEqual(["Open"]);
});

it("does not pass access on to a new source with the same name", () => {
  t.advice.setAiAccess("Open", true);
  t.advice.remove("Open");
  t.save("Open", { text: "Walk again." });
  expect(readable()).toEqual([]);
});
