import { and, asc, between, eq, max, sql } from "drizzle-orm";
import type { AppDatabase } from "../../db/connection.js";
import { dailyData } from "../../db/schema.js";
import type { DateRange } from "../../shared/dates.js";
import type { DayStatus } from "./day-status.js";
import type { DailyMetric } from "./metrics.js";

export interface StoredDay<V> {
  date: string;
  status: DayStatus;
  value: V | null;
  /** The device had uploaded the whole day, so it need not be fetched again. */
  complete: boolean;
}

export function saveDays<V>(
  db: AppDatabase,
  metric: DailyMetric<V>,
  days: readonly StoredDay<V>[],
  fetchedAt: string,
): void {
  db.transaction((tx) => {
    for (const day of days) {
      tx.insert(dailyData)
        .values({ metric: metric.name, ...day, fetchedAt })
        .onConflictDoUpdate({
          target: [dailyData.metric, dailyData.date],
          set: {
            status: sql`excluded.status`,
            value: sql`excluded.value`,
            complete: sql`excluded.complete`,
            fetchedAt: sql`excluded.fetched_at`,
          },
        })
        .run();
    }
  });
}

/** Returns the stored days in date order. Days never fetched are absent. */
export function loadDays<V>(
  db: AppDatabase,
  metric: DailyMetric<V>,
  { from, to }: DateRange,
): StoredDay<V>[] {
  return db
    .select()
    .from(dailyData)
    .where(
      and(eq(dailyData.metric, metric.name), between(dailyData.date, from, to)),
    )
    .orderBy(asc(dailyData.date))
    .all()
    .map(({ date, status, value, complete }) => ({
      date,
      status,
      value: value === null ? null : metric.valueSchema.parse(value),
      complete,
    }));
}

export function lastFetchedAt<V>(
  db: AppDatabase,
  metric: DailyMetric<V>,
): string | null {
  const row = db
    .select({ at: max(dailyData.fetchedAt) })
    .from(dailyData)
    .where(eq(dailyData.metric, metric.name))
    .get();
  return row?.at ?? null;
}

/**
 * Also clears the values from SQLite's free pages and write-ahead log. Returns
 * false if another program using the database prevented any of this.
 */
export function deleteAllDays(db: AppDatabase): boolean {
  try {
    db.delete(dailyData).run();
    db.$client.exec("VACUUM");
    const blocked = db.$client.pragma("wal_checkpoint(TRUNCATE)", {
      simple: true,
    });
    return blocked === 0;
  } catch {
    return false;
  }
}
