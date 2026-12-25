import type { DailySteps } from "../health-connector/index.js";
import { addDays, datesIn } from "../shared/dates.js";

const DAYS_TO_MEET = 5;

export type DayOutcome = "met" | "missed" | "unknown" | "in_progress";
export type WeekOutcome =
  "met" | "missed" | "insufficient_data" | "in_progress" | "not_started";

export interface GoalDay {
  date: string;
  outcome: DayOutcome;
  /** Today's count is a running total. */
  steps: number | null;
}

export interface GoalWeek {
  week: number;
  from: string;
  to: string;
  target: number;
  outcome: WeekOutcome;
  met: number;
  missed: number;
  unknown: number;
  /** Only the days up to today. */
  days: GoalDay[];
}

export interface Progress {
  weeks: GoalWeek[];
  met: number;
  missed: number;
  unknown: number;
  /** Per recorded day. Null if there are none. */
  averageSteps: number | null;
}

/** `asAt` is today, or the day a goal was cancelled. */
export function calculateProgress(
  goal: { startDate: string; weeklyTargets: readonly number[] },
  steps: readonly DailySteps[],
  asAt: string,
): Progress {
  const byDate = new Map(steps.map((day) => [day.date, day]));
  const weeks = goal.weeklyTargets.map((target, index) => {
    const from = addDays(goal.startDate, index * 7);
    const to = addDays(from, 6);
    const days = datesIn({ from, to })
      .filter((date) => date <= asAt)
      .map((date) => judgeDay(date, byDate.get(date), target, asAt));
    const counts = countDays(days);
    return {
      week: index + 1,
      from,
      to,
      target,
      outcome: judgeWeek(counts, from, to, asAt),
      ...counts,
      days,
    };
  });
  const recorded = weeks
    .flatMap(({ days }) => days)
    .filter(({ outcome }) => outcome === "met" || outcome === "missed")
    .map((day) => day.steps ?? 0);
  return {
    weeks,
    ...countDays(weeks.flatMap(({ days }) => days)),
    averageSteps: recorded.length
      ? Math.round(
          recorded.reduce((sum, value) => sum + value, 0) / recorded.length,
        )
      : null,
  };
}

function judgeDay(
  date: string,
  day: DailySteps | undefined,
  target: number,
  asAt: string,
): GoalDay {
  if (date === asAt) {
    const steps = day && "steps" in day ? (day.steps ?? null) : null;
    return { date, outcome: "in_progress", steps };
  }
  if (day?.status !== "recorded") {
    return { date, outcome: "unknown", steps: null };
  }
  const outcome = day.steps >= target ? "met" : "missed";
  return { date, outcome, steps: day.steps };
}

type Counts = Pick<GoalWeek, "met" | "missed" | "unknown">;

function countDays(days: readonly GoalDay[]): Counts {
  const count = (outcome: DayOutcome) =>
    days.filter((day) => day.outcome === outcome).length;
  return {
    met: count("met"),
    missed: count("missed"),
    unknown: count("unknown"),
  };
}

function judgeWeek(
  { met, missed }: Counts,
  from: string,
  to: string,
  asAt: string,
): WeekOutcome {
  if (asAt < from) return "not_started";
  if (met >= DAYS_TO_MEET) return "met";
  if (7 - missed < DAYS_TO_MEET) return "missed";
  return asAt > to ? "insufficient_data" : "in_progress";
}
