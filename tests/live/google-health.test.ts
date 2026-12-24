import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type AppDatabase, openDatabase } from "../../src/db/connection.js";
import {
  type HealthConnector,
  openHealthConnector,
} from "../../src/health-connector/index.js";
import { lastDays } from "../../src/shared/dates.js";
import type { Result } from "../../src/shared/result.js";

const DAYS = 30;

let home: string;
let db: AppDatabase;
let connector: HealthConnector;

beforeAll(() => {
  // A temporary database, so the test never changes the real one.
  home = mkdtempSync(join(tmpdir(), "stayhealthy-live-"));
  db = openDatabase(home);
  connector = openHealthConnector(db, process.env);
});
afterAll(() => {
  db.$client.close();
  rmSync(home, { recursive: true });
});

/** Fails with the error code only. Test output must never show a value. */
function read<T>(result: Result<T, string>): T {
  if (!result.ok) throw new Error(`Google Health read failed: ${result.error}`);
  return result.value;
}

it("lists a device that has synced", async () => {
  const devices = read(await connector.getDeviceStatus());

  expect(devices.some((device) => device.lastSyncTime !== null)).toBe(true);
});

it.each([
  ["steps", () => connector.getDailySteps(lastDays(DAYS, new Date()))],
  ["sleep", () => connector.getSleep(lastDays(DAYS, new Date()))],
])(`reads ${DAYS} days of %s`, async (_, load) => {
  const { days, stale } = read<{
    days: { status: string }[];
    stale: boolean;
  }>(await load());

  expect(stale).toBe(false);
  expect(days.length).toBe(DAYS);
  expect(days.some((day) => day.status === "recorded")).toBe(true);
});
