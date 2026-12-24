import {
  addDays,
  type DateRange,
  datesIn,
  localDate,
} from "../../shared/dates.js";
import { ok, type Result } from "../../shared/result.js";
import type { HealthError } from "../api/client.js";
import type { DayStatus } from "./day-status.js";
import type { DailyMetric, Day } from "./metrics.js";
import { lastFetchedAt, loadDays, type StoredDay } from "./store.js";
import { type SyncDeps, syncMetric } from "./sync.js";

const MAX_AGE_MS = 15 * 60_000;
/** Devices can upload late, so recent days are always fetched again. */
const REFETCH_DAYS = 7;

export interface DailySeries<Day> {
  /** One entry for each requested day, oldest first. */
  days: Day[];
  /** When the data was last fetched from Google. */
  asOf: string;
  /** Google could not be reached, so newer data may exist. */
  stale: boolean;
}

/** Returns stored days, after a sync if they are old or some are missing. */
export async function readSeries<V, S extends DayStatus>(
  deps: SyncDeps,
  metric: DailyMetric<V, S>,
  range: DateRange,
): Promise<Result<DailySeries<Day<V, S>>, HealthError>> {
  const now = deps.now();
  const today = localDate(now);
  const stored = loadDays(deps.db, metric, range);
  const asOf = lastFetchedAt(deps.db, metric);
  const series = (days: StoredDay<V>[], asOf: string, stale: boolean) =>
    ok({ days: fillDays(metric, days, range, today), asOf, stale });

  const isRecent =
    asOf !== null && now.getTime() - Date.parse(asOf) <= MAX_AGE_MS;
  if (isRecent && stored.length === datesIn(range).length) {
    return series(stored, asOf, false);
  }

  const synced = await syncMetric(deps, metric, {
    from: refetchFrom(stored, range, today),
    to: today,
  });
  if (synced.ok) {
    return series(
      loadDays(deps.db, metric, range),
      lastFetchedAt(deps.db, metric) ?? now.toISOString(),
      false,
    );
  }
  const isTemporary =
    synced.error === "unavailable" || synced.error === "rate_limited";
  return isTemporary && asOf !== null && stored.length > 0
    ? series(stored, asOf, true)
    : synced;
}

function refetchFrom<V>(
  stored: readonly StoredDay<V>[],
  range: DateRange,
  today: string,
): string {
  const complete = new Set(
    stored.filter((day) => day.complete).map((day) => day.date),
  );
  const recent = addDays(today, 1 - REFETCH_DAYS);
  const isNeeded = (date: string) => !complete.has(date) && date < recent;
  return datesIn(range).find(isNeeded) ?? recent;
}

function fillDays<V, S extends DayStatus>(
  metric: DailyMetric<V, S>,
  stored: readonly StoredDay<V>[],
  range: DateRange,
  today: string,
): Day<V, S>[] {
  const byDate = new Map(stored.map((day) => [day.date, day]));
  return datesIn(range).map((date) => {
    const day = byDate.get(date);
    // A running total saved before midnight is not the full day.
    const isUsable = day && (day.status !== "in_progress" || date === today);
    const entry = isUsable
      ? { date, status: day.status, ...day.value }
      : {
          date,
          status: metric.statusOf({
            date,
            today,
            lastSync: null,
            hasValue: false,
          }),
        };
    // TypeScript can't match a status to its fields while S is generic.
    return entry as unknown as Day<V, S>;
  });
}
