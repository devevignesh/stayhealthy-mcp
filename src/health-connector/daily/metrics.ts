import { z } from "zod";
import type { DateRange } from "../../shared/dates.js";
import type { Result } from "../../shared/result.js";
import {
  ACTIVE_MINUTES_MAX_DAYS,
  type ActiveMinutes,
  fetchDailyActiveMinutes,
} from "../api/active-minutes.js";
import type { HealthClient, HealthError } from "../api/client.js";
import { fetchDailySteps, STEPS_MAX_DAYS } from "../api/steps.js";
import { activityStatus, type DayFacts, type DayStatus } from "./day-status.js";

/** Describes how one kind of daily data is fetched and stored. */
export interface DailyMetric<V> {
  name: "steps" | "active_minutes";
  /** Google's limit for one request. */
  maxDays: number;
  valueSchema: z.ZodType<V>;
  fetch(
    client: HealthClient,
    range: DateRange,
  ): Promise<Result<Map<string, V>, HealthError>>;
  statusOf(day: DayFacts): DayStatus;
}

/** Only a recorded day has a full value. Today's value is a running total. */
export type ActivityDay<V> = { date: string } & (
  | ({ status: "recorded" } & V)
  | ({ status: "in_progress" } & Partial<V>)
  | { status: "not_worn" | "not_synced" }
);

export type DailySteps = ActivityDay<{ steps: number }>;
export type DailyActiveMinutes = ActivityDay<ActiveMinutes>;

export const STEPS: DailyMetric<{ steps: number }> = {
  name: "steps",
  maxDays: STEPS_MAX_DAYS,
  valueSchema: z.object({ steps: z.number() }),
  fetch: fetchDailySteps,
  statusOf: activityStatus,
};

export const ACTIVE_MINUTES: DailyMetric<ActiveMinutes> = {
  name: "active_minutes",
  maxDays: ACTIVE_MINUTES_MAX_DAYS,
  valueSchema: z.object({
    light: z.number(),
    moderate: z.number(),
    vigorous: z.number(),
  }),
  fetch: fetchDailyActiveMinutes,
  statusOf: activityStatus,
};
