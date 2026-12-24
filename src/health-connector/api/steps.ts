import { z } from "zod";
import type { DateRange } from "../../shared/dates.js";
import type { HealthClient } from "./client.js";
import { count, fetchDailyRollup } from "./daily-rollup.js";

export const STEPS_MAX_DAYS = 90;

const pointSchema = z.object({
  steps: z.object({ countSum: count }).optional(),
});

export function fetchDailySteps(client: HealthClient, range: DateRange) {
  return fetchDailyRollup(client, {
    dataType: "steps",
    range,
    pointSchema,
    toValue: ({ steps }) => steps && { steps: steps.countSum },
  });
}
