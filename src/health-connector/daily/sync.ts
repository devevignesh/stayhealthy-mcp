import type { AppDatabase } from "../../db/connection.js";
import {
  type DateRange,
  datesIn,
  localDate,
  splitRange,
} from "../../shared/dates.js";
import { ok, type Result } from "../../shared/result.js";
import type { HealthClient, HealthError } from "../api/client.js";
import { fetchDevices } from "../api/devices.js";
import { endedBeforeSync, lastWearableSync } from "./day-status.js";
import type { DailyMetric } from "./metrics.js";
import { type StoredDay, saveDays } from "./store.js";

export interface SyncDeps {
  db: AppDatabase;
  client: HealthClient;
  now(): Date;
}

/** Fetches every day in the range. It stores all of them, or none on failure. */
export async function syncMetric<V>(
  { db, client, now }: SyncDeps,
  metric: DailyMetric<V>,
  range: DateRange,
): Promise<Result<void, HealthError>> {
  const startedAt = now();
  // Read first, so an upload during this sync cannot make a day look complete.
  const devices = await fetchDevices(client);
  if (!devices.ok && devices.error !== "scope_missing") return devices;
  const lastSync = devices.ok ? lastWearableSync(devices.value) : null;

  const values = new Map<string, V>();
  for (const part of splitRange(range, metric.maxDays)) {
    const fetched = await metric.fetch(client, part);
    if (!fetched.ok) return fetched;
    for (const [date, value] of fetched.value) values.set(date, value);
  }

  const today = localDate(startedAt);
  const days = datesIn(range).map((date): StoredDay<V> => {
    const value = values.get(date) ?? null;
    return {
      date,
      status: metric.statusOf({
        date,
        today,
        lastSync,
        hasValue: value !== null,
      }),
      value,
      complete: endedBeforeSync(date, lastSync),
    };
  });
  saveDays(db, metric, days, startedAt.toISOString());
  return ok(undefined);
}
