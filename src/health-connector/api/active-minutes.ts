import { z } from "zod";
import type { DateRange } from "../../shared/dates.js";
import type { HealthClient } from "./client.js";
import { count, fetchDailyRollup } from "./daily-rollup.js";

export const ACTIVE_MINUTES_MAX_DAYS = 14;

export interface ActiveMinutes {
  light: number;
  moderate: number;
  vigorous: number;
}

const pointSchema = z.object({
  activeMinutes: z
    .object({
      activeMinutesRollupByActivityLevel: z
        .array(z.object({ activityLevel: z.string(), activeMinutesSum: count }))
        .default([]),
    })
    .optional(),
});

export function fetchDailyActiveMinutes(
  client: HealthClient,
  range: DateRange,
) {
  return fetchDailyRollup(client, {
    dataType: "active-minutes",
    range,
    pointSchema,
    toValue({ activeMinutes }): ActiveMinutes | undefined {
      if (!activeMinutes) return undefined;
      const levels = activeMinutes.activeMinutesRollupByActivityLevel;
      const minutes = (level: string) =>
        levels.find((l) => l.activityLevel === level)?.activeMinutesSum ?? 0;
      return {
        light: minutes("LIGHT"),
        moderate: minutes("MODERATE"),
        vigorous: minutes("VIGOROUS"),
      };
    },
  });
}
