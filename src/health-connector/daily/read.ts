import type { AppDatabase } from "../../db/connection.js";
import { type DateRange, datesIn } from "../../shared/dates.js";
import type { ActivityDay, DailyMetric } from "./metrics.js";
import { loadDays } from "./store.js";

/** Returns one entry for each day in the range, from stored data only. */
export function readDays<V>(
  db: AppDatabase,
  metric: DailyMetric<V>,
  range: DateRange,
): ActivityDay<V>[] {
  const stored = new Map(
    loadDays(db, metric, range).map((day) => [day.date, day]),
  );
  return datesIn(range).map((date) => {
    const day = stored.get(date);
    return {
      date,
      status: day?.status ?? "not_synced",
      ...day?.value,
    } as ActivityDay<V>;
  });
}
