import type { DailySteps } from "../health-connector/index.js";
import type { Profile } from "./profile.js";

/** Product defaults. They are not medical guidance or any source's advice. */
export const BASELINE_DAYS = 28;
export const MIN_RECORDED_DAYS = 14;
export const GOAL_WEEKS = 4;
export const WEEKLY_INCREASE = 500;
export const MIN_TARGET = 1000;
export const MAX_TARGET = 20_000;

export type Baseline =
  | { status: "ok"; steps: number; recordedDays: number }
  | { status: "insufficient_data"; recordedDays: number };

/** Unworn and unsynced days are left out, never counted as zero. */
export function calculateBaseline(days: readonly DailySteps[]): Baseline {
  const steps = days.flatMap((day) =>
    day.status === "recorded" ? [day.steps] : [],
  );
  const recordedDays = steps.length;
  if (recordedDays < MIN_RECORDED_DAYS) {
    return { status: "insufficient_data", recordedDays };
  }
  return {
    status: "ok",
    steps: Math.floor(median(steps) / 100) * 100,
    recordedDays,
  };
}

function median(values: readonly number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.slice(
    Math.ceil(sorted.length / 2) - 1,
    Math.floor(sorted.length / 2) + 1,
  );
  return middle.reduce((sum, value) => sum + value, 0) / middle.length;
}

/** Rises from the baseline to the target. Never asks for less walking. */
export function weeklyTargets(baseline: number, target: number): number[] {
  return Array.from({ length: GOAL_WEEKS }, (_, week) =>
    baseline >= target
      ? target
      : Math.min(baseline + WEEKLY_INCREASE * (week + 1), target),
  );
}

export const isTargetInRange = (target: number): boolean =>
  Number.isInteger(target) && target >= MIN_TARGET && target <= MAX_TARGET;

export function checkProfile(
  profile: Profile | null,
): "profile_incomplete" | "needs_clinician_advice" | null {
  if (!profile || profile.needsClinicianAdvice === null) {
    return "profile_incomplete";
  }
  return profile.needsClinicianAdvice ? "needs_clinician_advice" : null;
}

export const isAgeInRange = (
  age: number,
  min: number | null,
  max: number | null,
): boolean => (min === null || age >= min) && (max === null || age <= max);

const count = (value: number) => value.toLocaleString("en-US");

/** The calculation in plain words. It names no source. */
export function explainTargets(goal: {
  adviceTarget: number;
  baselineSteps: number;
  baselineDays: number;
  weeklyTargets: readonly number[];
}): string {
  const { adviceTarget, baselineSteps, baselineDays } = goal;
  const target = count(adviceTarget);
  const baseline = `Your baseline is ${count(baselineSteps)} steps a day: the median of ${baselineDays} recorded days, rounded down to the nearest 100.`;
  if (baselineSteps >= adviceTarget) {
    return `${baseline} That is already at or above the ${target} in the advice, so all four weeks use ${target} as a minimum to keep up. There is no reason to walk less than you do now.`;
  }
  const week = goal.weeklyTargets.indexOf(adviceTarget) + 1;
  const end =
    week > 0
      ? `It reaches ${target} in week ${week}.`
      : `Week ${GOAL_WEEKS} is a step toward ${target}, not the target itself.`;
  return `${baseline} Each week adds ${WEEKLY_INCREASE} steps, up to the ${target} in the advice. ${end}`;
}

export const PROGRESSION_NOTICE =
  "Adding 500 steps a week, and counting a week as met after 5 of its 7 days, are StayHealthy defaults. They are not medical guidance or the source's advice.";
