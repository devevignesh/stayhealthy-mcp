import { z } from "zod";
import type { DateRange } from "../../shared/dates.js";
import type { Result } from "../../shared/result.js";
import {
  ACTIVE_MINUTES_MAX_DAYS,
  type ActiveMinutes,
  fetchDailyActiveMinutes,
} from "../api/active-minutes.js";
import type { HealthClient, HealthError } from "../api/client.js";
import { fetchDailySleep, type Sleep } from "../api/sleep.js";
import { fetchDailySteps, STEPS_MAX_DAYS } from "../api/steps.js";
import {
  type ActivityStatus,
  activityStatus,
  type DayFacts,
  type DayStatus,
  type SleepStatus,
  sleepStatus,
} from "./day-status.js";

/** Describes how one kind of daily data is fetched and stored. */
export interface DailyMetric<V, S extends DayStatus = DayStatus> {
  name: "steps" | "active_minutes" | "sleep";
  /** Google's limit for one request. */
  maxDays: number;
  valueSchema: z.ZodType<V>;
  fetch(
    client: HealthClient,
    range: DateRange,
  ): Promise<Result<Map<string, V>, HealthError>>;
  statusOf(day: DayFacts): S;
}

/** Only a recorded day has a full value. Today's value is a running total. */
export type Day<V, S extends DayStatus> = {
  date: string;
} & (S extends "recorded"
  ? { status: S } & V
  : S extends "in_progress"
    ? { status: S } & Partial<V>
    : { status: S });

export type DailySteps = Day<{ steps: number }, ActivityStatus>;
export type DailyActiveMinutes = Day<ActiveMinutes, ActivityStatus>;
export type DailySleep = Day<Sleep, SleepStatus>;

export const STEPS: DailyMetric<{ steps: number }, ActivityStatus> = {
  name: "steps",
  maxDays: STEPS_MAX_DAYS,
  valueSchema: z.object({ steps: z.number() }),
  fetch: fetchDailySteps,
  statusOf: activityStatus,
};

export const ACTIVE_MINUTES: DailyMetric<ActiveMinutes, ActivityStatus> = {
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

export const SLEEP: DailyMetric<Sleep, SleepStatus> = {
  name: "sleep",
  // Google documents no limit. This is the longest range StayHealthy offers.
  maxDays: 90,
  valueSchema: z.object({
    sessions: z.array(
      z.object({
        start: z.string(),
        end: z.string(),
        minutesAsleep: z.number(),
        nap: z.boolean(),
      }),
    ),
  }),
  fetch: fetchDailySleep,
  statusOf: sleepStatus,
};
