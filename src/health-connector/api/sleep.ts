import { z } from "zod";
import { addDays, type DateRange } from "../../shared/dates.js";
import { err, ok, type Result } from "../../shared/result.js";
import { GOOGLE_SCOPES } from "../auth/oauth.js";
import type { HealthClient, HealthError } from "./client.js";
import { count, WEARABLES } from "./daily-rollup.js";

export interface SleepSession {
  start: string;
  end: string;
  minutesAsleep: number;
  nap: boolean;
}

export interface Sleep {
  /** Oldest first. A night can be split into several sessions. */
  sessions: SleepSession[];
}

const instant = z.iso.datetime({ offset: true });

const pageSchema = z.object({
  dataPoints: z
    .array(
      z.object({
        sleep: z.object({
          interval: z.object({
            startTime: instant,
            endTime: instant,
            endUtcOffset: z.string().regex(/^-?\d{1,5}s$/),
          }),
          metadata: z.object({ nap: z.boolean().default(false) }).optional(),
          summary: z.object({ minutesAsleep: count.optional() }).optional(),
        }),
      }),
    )
    .default([]),
  nextPageToken: z.string().optional(),
});

/** Groups sessions by the local date on which each one ended. */
export async function fetchDailySleep(
  client: HealthClient,
  range: DateRange,
): Promise<Result<Map<string, Sleep>, HealthError>> {
  const days = new Map<string, Sleep>();
  const seen = new Set<string>();
  let pageToken: string | undefined;
  do {
    const page = await client.request({
      path: "dataTypes/sleep/dataPoints:reconcile",
      query: {
        filter: `sleep.interval.civil_end_time >= "${range.from}" AND sleep.interval.civil_end_time < "${addDays(range.to, 1)}"`,
        pageSize: "25",
        dataSourceFamily: WEARABLES,
        ...(pageToken ? { pageToken } : {}),
      },
      scope: GOOGLE_SCOPES[1],
      schema: pageSchema,
    });
    if (!page.ok) return page;
    for (const { sleep } of page.value.dataPoints) {
      const minutesAsleep = sleep.summary?.minutesAsleep;
      // Google is still processing this session. A later sync picks it up.
      if (minutesAsleep === undefined) continue;
      const { startTime, endTime, endUtcOffset } = sleep.interval;
      const date = dateAtOffset(endTime, endUtcOffset);
      const day = days.get(date) ?? { sessions: [] };
      day.sessions.push({
        start: new Date(startTime).toISOString(),
        end: new Date(endTime).toISOString(),
        minutesAsleep,
        nap: sleep.metadata?.nap ?? false,
      });
      days.set(date, day);
    }
    pageToken = page.value.nextPageToken;
    if (pageToken) {
      if (seen.has(pageToken)) return err("invalid_response");
      seen.add(pageToken);
    }
  } while (pageToken);
  for (const { sessions } of days.values()) {
    sessions.sort((a, b) => a.end.localeCompare(b.end));
  }
  return ok(days);
}

function dateAtOffset(time: string, offset: string): string {
  const local = Date.parse(time) + Number.parseInt(offset, 10) * 1000;
  return new Date(local).toISOString().slice(0, 10);
}

/** Night is null when only naps were recorded, because the night is unknown. */
export function sleepMinutes(sessions: readonly SleepSession[]): {
  night: number | null;
  naps: number;
} {
  const total = (parts: readonly SleepSession[]) =>
    parts.reduce((sum, part) => sum + part.minutesAsleep, 0);
  const night = sessions.filter((part) => !part.nap);
  return {
    night: night.length ? total(night) : null,
    naps: total(sessions.filter((part) => part.nap)),
  };
}
