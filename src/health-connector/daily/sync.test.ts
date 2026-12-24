import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AppDatabase, openDatabase } from "../../db/connection.js";
import { dailyData } from "../../db/schema.js";
import { type DateRange, lastDays } from "../../shared/dates.js";
import { err, ok, type Result } from "../../shared/result.js";
import type { HealthClient, HealthError } from "../api/client.js";
import { type DailyMetric, STEPS } from "./metrics.js";
import { loadDays } from "./store.js";
import { syncMetric } from "./sync.js";

const NOW = new Date(2026, 11, 24, 12);
const at = (day: number, hour: number) =>
  new Date(2026, 11, day, hour).toISOString();

let directory: string;
let db: AppDatabase;
let devices: Result<unknown, HealthError>;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "stayhealthy-sync-"));
  db = openDatabase(directory);
  devices = synced(at(24, 9));
});
afterEach(() => {
  db.$client.close();
  rmSync(directory, { recursive: true });
});

const synced = (lastSyncTime: string) =>
  ok({
    pairedDevices: [
      { deviceType: "TRACKER", deviceVersion: "Fitbit Air", lastSyncTime },
    ],
  });

const client: HealthClient = {
  async request({ schema }) {
    return devices.ok ? ok(schema.parse(devices.value)) : devices;
  },
};

function stepsReturning(
  reply: (range: DateRange) => Result<Record<string, number>, HealthError>,
): DailyMetric<{ steps: number }> {
  return {
    ...STEPS,
    async fetch(_, range) {
      const result = reply(range);
      if (!result.ok) return result;
      return ok(
        new Map(
          Object.entries(result.value).map(([date, steps]) => [
            date,
            { steps },
          ]),
        ),
      );
    },
  };
}

const sync = (metric: DailyMetric<{ steps: number }>, days: number) =>
  syncMetric({ db, client, now: () => NOW }, metric, lastDays(days, NOW));

describe("syncMetric", () => {
  it("stores one entry with a status for every day", async () => {
    const metric = stepsReturning(() =>
      ok({ "2026-12-22": 0, "2026-12-23": 8000, "2026-12-24": 500 }),
    );
    expect(await sync(metric, 4)).toEqual(ok(undefined));

    expect(loadDays(db, STEPS, lastDays(4, NOW))).toMatchObject([
      { date: "2026-12-21", status: "not_worn", value: null },
      { date: "2026-12-22", status: "recorded", value: { steps: 0 } },
      { date: "2026-12-23", status: "recorded", value: { steps: 8000 } },
      { date: "2026-12-24", status: "in_progress", value: { steps: 500 } },
    ]);
  });

  it("updates days instead of duplicating them", async () => {
    await sync(
      stepsReturning(() => ok({ "2026-12-23": 100 })),
      30,
    );
    await sync(
      stepsReturning(() => ok({ "2026-12-23": 200 })),
      30,
    );

    const rows = db.select().from(dailyData).all();
    expect(rows).toHaveLength(30);
    expect(rows.find((r) => r.date === "2026-12-23")?.value).toEqual({
      steps: 200,
    });
  });

  it("marks a day complete only when it ended before the device sync", async () => {
    devices = synced(at(23, 15));
    await sync(
      stepsReturning(() => ok({ "2026-12-22": 7000, "2026-12-23": 900 })),
      3,
    );
    expect(
      loadDays(db, STEPS, lastDays(3, NOW)).map((d) => d.complete),
    ).toEqual([true, false, false]);
  });

  it("still syncs when the device permission was declined", async () => {
    devices = err("scope_missing");
    await sync(
      stepsReturning(() => ok({ "2026-12-23": 8000 })),
      3,
    );
    expect(loadDays(db, STEPS, lastDays(3, NOW)).map((d) => d.status)).toEqual([
      "not_synced",
      "recorded",
      "in_progress",
    ]);
  });

  it("stores nothing if any part of the range fails", async () => {
    const ranges: DateRange[] = [];
    const metric = {
      ...stepsReturning((range) => {
        ranges.push(range);
        return ranges.length === 2 ? err("unavailable") : ok({});
      }),
      maxDays: 2,
    };
    expect(await sync(metric, 5)).toEqual(err("unavailable"));
    expect(ranges).toHaveLength(2);
    expect(db.select().from(dailyData).all()).toEqual([]);
  });

  it("reports a device request failure", async () => {
    devices = err("unavailable");
    expect(
      await sync(
        stepsReturning(() => ok({})),
        3,
      ),
    ).toEqual(err("unavailable"));
  });
});
