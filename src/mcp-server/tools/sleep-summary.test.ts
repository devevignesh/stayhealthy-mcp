import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AdviceBase } from "../../advice-kb/index.js";
import { type AppDatabase, openDatabase } from "../../db/connection.js";
import type { GoalEngine } from "../../goal-engine/index.js";
import type { HealthClient } from "../../health-connector/api/client.js";
import { createHealthConnector } from "../../health-connector/connector.js";
import { err, ok } from "../../shared/result.js";
import { createServer } from "../server.js";

const START = new Date(2026, 11, 24, 12);

let directory: string;
let db: AppDatabase;
let client: Client;
let now: Date;
let sessions: { date: string; minutes: number; nap?: boolean }[];
let failure: "unavailable" | "scope_missing" | null;

const google: HealthClient = {
  async request({ path, schema }) {
    if (path === "pairedDevices") return ok(schema.parse({}));
    if (!path.includes("/sleep/")) {
      return ok(schema.parse({ rollupDataPoints: [] }));
    }
    if (failure) return err(failure);
    const dataPoints = sessions.map(({ date, minutes, nap }) => ({
      sleep: {
        interval: {
          startTime: `${date}T00:00:00Z`,
          endTime: `${date}T07:00:00Z`,
          endUtcOffset: "0s",
        },
        metadata: nap ? { nap } : {},
        summary: { minutesAsleep: String(minutes) },
      },
    }));
    return ok(schema.parse({ dataPoints }));
  },
};

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "stayhealthy-sleep-"));
  db = openDatabase(directory);
  now = START;
  failure = null;
  sessions = [
    { date: "2026-12-20", minutes: 300 },
    { date: "2026-12-20", minutes: 101 },
    { date: "2026-12-21", minutes: 420 },
    { date: "2026-12-21", minutes: 30, nap: true },
    { date: "2026-12-22", minutes: 45, nap: true },
  ];
  const connector = createHealthConnector({
    store: { load: async () => null },
    consent: { hasAiConsent: () => true },
    client: google,
    db,
    now: () => now,
  });
  const server = createServer({
    connector,
    advice: {} as AdviceBase,
    goals: {} as GoalEngine,
    log: () => {},
    now: () => now,
  });
  client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
});

afterEach(async () => {
  await client.close();
  db.$client.close();
  rmSync(directory, { recursive: true });
});

const call = (args: Record<string, unknown> = {}) =>
  client.callTool({ name: "get_sleep_summary", arguments: args });

describe("get_sleep_summary", () => {
  it("averages only recorded nights and reports naps separately", async () => {
    const result = await call({ days: 4 });
    expect(result.structuredContent).toMatchObject({
      from: "2026-12-21",
      recorded_nights: 1,
      average_minutes_asleep: 420,
      missing_nights: 3,
    });

    const all = await call({ days: 5 });
    expect(all.structuredContent).toEqual({
      from: "2026-12-20",
      to: "2026-12-24",
      as_of: START.toISOString(),
      stale: false,
      recorded_nights: 2,
      missing_nights: 3,
      average_minutes_asleep: 411,
      nights: [
        {
          date: "2026-12-20",
          status: "recorded",
          minutes_asleep: 401,
          nap_minutes: 0,
        },
        {
          date: "2026-12-21",
          status: "recorded",
          minutes_asleep: 420,
          nap_minutes: 30,
        },
        { date: "2026-12-22", status: "no_record", nap_minutes: 45 },
        { date: "2026-12-23", status: "no_record" },
        { date: "2026-12-24", status: "no_record" },
      ],
      limitations: expect.stringMatching(/not worn/),
    });
    expect(JSON.stringify(all.content)).toMatch(
      /6 h 51 min.*2 of 5 nights.*3 nights/,
    );
  });

  it("has no average when no night is recorded", async () => {
    sessions = [];
    const result = await call({ days: 3 });
    expect(result.structuredContent).toMatchObject({
      recorded_nights: 0,
      missing_nights: 3,
      average_minutes_asleep: null,
    });
    expect(JSON.stringify(result.content)).toContain("No nights");
  });

  it("covers 30 days by default and rejects a range outside 1 to 90", async () => {
    expect((await call()).structuredContent).toMatchObject({
      from: "2026-11-25",
      to: "2026-12-24",
    });
    for (const days of [0, 91, 1.5]) {
      expect((await call({ days })).isError).toBe(true);
    }
  });

  it("explains a declined sleep permission while activity still works", async () => {
    failure = "scope_missing";
    expect(await call()).toMatchObject({
      isError: true,
      structuredContent: { code: "scope_missing" },
    });
    const activity = await client.callTool({ name: "get_activity_summary" });
    expect(activity.isError).toBeFalsy();
  });

  it("says when stored data could not be refreshed", async () => {
    await call({ days: 5 });
    now = new Date(START.getTime() + 60 * 60_000);
    failure = "unavailable";
    const result = await call({ days: 5 });

    expect(result.structuredContent).toMatchObject({
      as_of: START.toISOString(),
      stale: true,
      average_minutes_asleep: 411,
    });
    expect(JSON.stringify(result.content)).toContain("could not be refreshed");
  });

  it("answers 90 stored days in under 500 ms without calling Google", async () => {
    await call({ days: 90 });
    failure = "unavailable";
    const startedAt = performance.now();
    const result = await call({ days: 90 });

    expect(performance.now() - startedAt).toBeLessThan(500);
    expect(result.structuredContent).toMatchObject({ stale: false });
  });
});
