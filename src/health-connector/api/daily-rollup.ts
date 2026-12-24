import { z } from "zod";
import {
  addDays,
  type DateRange,
  dateParts,
  formatDate,
} from "../../shared/dates.js";
import { err, ok, type Result } from "../../shared/result.js";
import { GOOGLE_SCOPES } from "../auth/oauth.js";
import type { HealthClient, HealthError } from "./client.js";

/** Leaves out phone estimates and manual entries. */
export const WEARABLES = "users/me/dataSourceFamilies/google-wearables";

/** Google sends 64-bit integers as strings. */
export const count = z
  .string()
  .regex(/^\d{1,9}$/)
  .transform(Number);

const pageOf = <V extends z.ZodType>(valueSchema: V) =>
  z.object({
    rollupDataPoints: z
      .array(
        z.intersection(
          z.object({
            civilStartTime: z.object({
              date: z.object({
                year: z.number().int(),
                month: z.number().int(),
                day: z.number().int(),
              }),
            }),
          }),
          valueSchema,
        ),
      )
      .default([]),
    nextPageToken: z.string().optional(),
  });

/**
 * Reads one value per day. Days Google leaves unset are not in the map, because
 * unset means "not worn" while zero means "worn, with no activity".
 */
export async function fetchDailyRollup<P, V>(
  client: HealthClient,
  options: {
    dataType: string;
    range: DateRange;
    pointSchema: z.ZodType<P>;
    toValue(point: P): V | undefined;
  },
): Promise<Result<Map<string, V>, HealthError>> {
  const { dataType, range, pointSchema, toValue } = options;
  const schema = pageOf(pointSchema);
  const values = new Map<string, V>();
  const seen = new Set<string>();
  let pageToken: string | undefined;
  do {
    const page = await client.request({
      path: `dataTypes/${dataType}/dataPoints:dailyRollUp`,
      body: {
        range: {
          start: { date: dateParts(range.from) },
          end: { date: dateParts(addDays(range.to, 1)) },
        },
        windowSizeDays: 1,
        dataSourceFamily: WEARABLES,
        ...(pageToken ? { pageToken } : {}),
      },
      scope: GOOGLE_SCOPES[0],
      schema,
    });
    if (!page.ok) return page;
    for (const point of page.value.rollupDataPoints) {
      const { year, month, day } = point.civilStartTime.date;
      const value = toValue(point);
      if (value !== undefined) values.set(formatDate(year, month, day), value);
    }
    pageToken = page.value.nextPageToken;
    if (pageToken) {
      if (seen.has(pageToken)) return err("invalid_response");
      seen.add(pageToken);
    }
  } while (pageToken);
  return ok(values);
}
