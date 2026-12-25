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
import { dateParts } from "../../shared/dates.js";
import { err, ok } from "../../shared/result.js";
import { createServer } from "../server.js";

const START = new Date(2026, 11, 24, 12);

let directory: string;
let db: AppDatabase;
let client: Client;
let now: Date;
let steps: Record<string, number>;
let online: boolean;

const google: HealthClient = {
  async request({ path, schema }) {
    if (!online) return err("unavailable");
    if (path === "pairedDevices") {
      return ok(
        schema.parse({
          pairedDevices: [
            {
              deviceType: "TRACKER",
              deviceVersion: "Fitbit Air",
              lastSyncTime: new Date(2026, 11, 23, 0).toISOString(),
            },
          ],
        }),
      );
    }
    const rollupDataPoints = Object.entries(steps).map(([date, count]) => ({
      civilStartTime: { date: dateParts(date) },
      steps: { countSum: String(count) },
      activeMinutes: {
        activeMinutesRollupByActivityLevel: [
          {
            activityLevel: "LIGHT",
            activeMinutesSum: String(Math.round(count / 100)),
          },
          { activityLevel: "MODERATE", activeMinutesSum: "10" },
        ],
      },
    }));
    return ok(schema.parse({ rollupDataPoints }));
  },
};

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "stayhealthy-activity-"));
  db = openDatabase(directory);
  now = START;
  online = true;
  steps = {
    "2026-12-20": 4000,
    "2026-12-21": 7001,
    "2026-12-24": 90000,
  };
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
  client.callTool({ name: "get_activity_summary", arguments: args });

describe("get_activity_summary", () => {
  it("averages only recorded days and gives every day a status", async () => {
    const result = await call({ days: 5 });

    expect(result.structuredContent).toEqual({
      from: "2026-12-20",
      to: "2026-12-24",
      as_of: START.toISOString(),
      stale: false,
      steps: {
        recorded_days: 2,
        average: 5501,
        days: [
          { date: "2026-12-20", status: "recorded", steps: 4000 },
          { date: "2026-12-21", status: "recorded", steps: 7001 },
          { date: "2026-12-22", status: "not_worn" },
          { date: "2026-12-23", status: "not_synced" },
          { date: "2026-12-24", status: "in_progress", steps: 90000 },
        ],
      },
      active_minutes: {
        recorded_days: 2,
        average: { light: 55, moderate: 10, vigorous: 0 },
        days: expect.arrayContaining([
          {
            date: "2026-12-20",
            status: "recorded",
            light: 40,
            moderate: 10,
            vigorous: 0,
          },
          { date: "2026-12-22", status: "not_worn" },
        ]),
      },
      limitations: expect.stringMatching(/part of a day/),
    });
    expect(JSON.stringify(result.content)).toMatch(
      /5501 steps a day.*2 of 5 days/,
    );
  });

  it("has no average when no day is recorded", async () => {
    steps = {};
    const result = await call({ days: 3 });
    expect(result.structuredContent).toMatchObject({
      steps: { recorded_days: 0, average: null },
      active_minutes: { recorded_days: 0, average: null },
    });
    expect(JSON.stringify(result.content)).toContain("No full days");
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

  it("says when stored data could not be refreshed", async () => {
    await call({ days: 5 });
    now = new Date(START.getTime() + 60 * 60_000);
    online = false;
    const result = await call({ days: 5 });

    expect(result.structuredContent).toMatchObject({
      as_of: START.toISOString(),
      stale: true,
      steps: { average: 5501 },
    });
    expect(JSON.stringify(result.content)).toContain("could not be refreshed");
  });

  it("explains a failure with nothing stored", async () => {
    online = false;
    expect(await call()).toMatchObject({
      isError: true,
      structuredContent: { code: "unavailable" },
    });
  });

  it("answers 90 stored days in under 500 ms without calling Google", async () => {
    await call({ days: 90 });
    online = false;
    const startedAt = performance.now();
    const result = await call({ days: 90 });

    expect(performance.now() - startedAt).toBeLessThan(500);
    expect(result.structuredContent).toMatchObject({ stale: false });
  });
});
