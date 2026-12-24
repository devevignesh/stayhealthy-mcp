import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AppDatabase, openDatabase } from "../../db/connection.js";
import {
  addDays,
  type DateRange,
  datesIn,
  lastDays,
} from "../../shared/dates.js";
import { err, ok } from "../../shared/result.js";
import type { HealthClient, HealthError } from "../api/client.js";
import { type DailyMetric, STEPS } from "./metrics.js";
import { readSeries } from "./read.js";

const MINUTE = 60_000;
const TODAY = "2026-12-24";

let directory: string;
let db: AppDatabase;
let now: Date;
let lastSync: Date;
let failure: HealthError | null;
let steps: number;
let fetched: DateRange[];
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "stayhealthy-read-"));
  db = openDatabase(directory);
  now = new Date(2026, 11, 24, 12);
  lastSync = new Date(2026, 11, 24, 11);
  failure = null;
  steps = 5000;
  fetched = [];
});
afterEach(() => {
  db.$client.close();
  rmSync(directory, { recursive: true });
});

const client: HealthClient = {
  async request({ schema }) {
    return ok(
      schema.parse({
        pairedDevices: [
          {
            deviceType: "TRACKER",
            deviceVersion: "Fitbit Air",
            lastSyncTime: lastSync.toISOString(),
          },
        ],
      }),
    );
  },
};

const metric: DailyMetric<{ steps: number }> = {
  ...STEPS,
  async fetch(_, range) {
    fetched.push(range);
    if (failure) return err(failure);
    return ok(new Map(datesIn(range).map((date) => [date, { steps }])));
  },
};

const read = (days: number) =>
  readSeries({ db, client, now: () => now }, metric, lastDays(days, now));
const later = (ms: number) => {
  now = new Date(now.getTime() + ms);
};

describe("readSeries", () => {
  it("syncs first when nothing is stored, and returns every day", async () => {
    const result = await read(30);

    expect(result).toMatchObject({
      ok: true,
      value: { asOf: now.toISOString(), stale: false },
    });
    const days = result.ok ? result.value.days : [];
    expect(days.map((d) => d.date)).toEqual(datesIn(lastDays(30, now)));
    expect(days.at(-1)).toEqual({
      date: TODAY,
      status: "in_progress",
      steps: 5000,
    });
  });

  it("uses stored data for 15 minutes, then syncs again", async () => {
    await read(30);
    later(15 * MINUTE);
    await read(30);
    expect(fetched).toHaveLength(1);

    later(1);
    await read(30);
    expect(fetched).toHaveLength(2);
  });

  it("fetches at least the last 7 days again, even for a shorter request", async () => {
    await read(30);
    later(16 * MINUTE);
    steps = 6000;
    const result = await read(2);

    expect(fetched.at(-1)).toEqual({ from: addDays(TODAY, -6), to: TODAY });
    expect(result).toMatchObject({
      value: { days: [{ steps: 6000 }, { steps: 6000 }] },
    });
  });

  it("fetches missing days even when stored data is recent", async () => {
    await read(10);
    await read(20);
    expect(fetched.at(-1)).toEqual({ from: addDays(TODAY, -19), to: TODAY });
  });

  it("fetches older days again if the device had not uploaded them", async () => {
    lastSync = new Date(2026, 11, 10, 12);
    await read(30);
    later(16 * MINUTE);
    await read(30);
    expect(fetched.at(-1)).toEqual({ from: "2026-12-10", to: TODAY });
  });

  it.each(["unavailable", "rate_limited"] as const)(
    "returns stored data marked stale when Google is %s",
    async (error) => {
      await read(10);
      const storedAt = now.toISOString();
      later(60 * MINUTE);
      failure = error;
      const result = await read(12);

      expect(result).toMatchObject({
        ok: true,
        value: { asOf: storedAt, stale: true },
      });
      const days = result.ok ? result.value.days : [];
      expect(days).toHaveLength(12);
      expect(days[0]).toEqual({
        date: addDays(TODAY, -11),
        status: "not_synced",
      });
      expect(days[2]).toMatchObject({ status: "recorded", steps: 5000 });
    },
  );

  it("does not present yesterday's running total as a finished day", async () => {
    await read(10);
    later(24 * 60 * MINUTE);
    failure = "unavailable";
    const result = await read(2);

    expect(result).toMatchObject({
      value: {
        days: [
          { date: TODAY, status: "not_synced" },
          { date: addDays(TODAY, 1), status: "in_progress" },
        ],
      },
    });
    expect(JSON.stringify(result)).not.toContain("steps");
  });

  it("returns the error when no requested day is stored", async () => {
    failure = "unavailable";
    expect(await read(30)).toEqual(err("unavailable"));
  });

  it("returns errors that the user must fix, even with stored data", async () => {
    await read(30);
    later(60 * MINUTE);
    failure = "reauth_required";
    expect(await read(30)).toEqual(err("reauth_required"));
  });
});
