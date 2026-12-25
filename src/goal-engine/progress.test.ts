import { describe, expect, it } from "vitest";
import type { DailySteps } from "../health-connector/index.js";
import { addDays } from "../shared/dates.js";
import { calculateProgress } from "./progress.js";

const START = "2026-12-01";
const goal = { startDate: START, weeklyTargets: [4500, 5000, 5500, 6000] };

/** m: met exactly, x: one step short, -: not worn, ?: not synced. */
function days(pattern: string, target = 4500): DailySteps[] {
  return [...pattern].map((mark, index) => {
    const date = addDays(START, index);
    if (mark === "-") return { date, status: "not_worn" };
    if (mark === "?") return { date, status: "not_synced" };
    return {
      date,
      status: "recorded",
      steps: mark === "m" ? target : target - 1,
    };
  });
}
const firstWeek = (pattern: string, asAt: string) =>
  calculateProgress(goal, days(pattern), asAt).weeks[0];

describe("a finished week", () => {
  it.each([
    ["mmmmmxx", "met"],
    ["mmmmm--", "met"],
    ["mmmmxxx", "missed"],
    ["mmmmxx-", "insufficient_data"],
    ["mmmm-??", "insufficient_data"],
    ["-------", "insufficient_data"],
    ["xxx----", "missed"],
    ["xx-----", "insufficient_data"],
  ])("%s is %s", (pattern, outcome) => {
    expect(firstWeek(pattern, "2026-12-08")?.outcome).toBe(outcome);
  });
});

describe("a week in progress", () => {
  it.each([
    ["", "2026-11-30", "not_started"],
    ["", "2026-12-01", "in_progress"],
    ["mm", "2026-12-03", "in_progress"],
    ["xx", "2026-12-03", "in_progress"],
    ["xxx", "2026-12-04", "missed"],
    ["mmmmm", "2026-12-06", "met"],
    // Sunday has not ended yet.
    ["mmmmxxm", "2026-12-07", "in_progress"],
  ])("%s at %s is %s", (pattern, asAt, outcome) => {
    expect(firstWeek(pattern, asAt)?.outcome).toBe(outcome);
  });
});

it("moves to the next week's target on day 8", () => {
  const { weeks } = calculateProgress(goal, days("mmmmmmmmm"), "2026-12-10");
  expect(weeks.map(({ from, to, target }) => [from, to, target])).toEqual([
    ["2026-12-01", "2026-12-07", 4500],
    ["2026-12-08", "2026-12-14", 5000],
    ["2026-12-15", "2026-12-21", 5500],
    ["2026-12-22", "2026-12-28", 6000],
  ]);
  expect(weeks[1]).toMatchObject({ met: 0, missed: 2, outcome: "in_progress" });
  expect(weeks[2]).toMatchObject({ outcome: "not_started", days: [] });
});

it("averages recorded days only and shows today's running total", () => {
  const steps: DailySteps[] = [
    ...days("mx-?"),
    { date: "2026-12-05", status: "in_progress", steps: 9000 },
  ];
  const progress = calculateProgress(goal, steps, "2026-12-05");
  expect(progress).toMatchObject({
    met: 1,
    missed: 1,
    unknown: 2,
    averageSteps: 4500,
  });
  expect(progress.weeks[0]?.days.at(-1)).toEqual({
    date: "2026-12-05",
    outcome: "in_progress",
    steps: 9000,
  });
});

it("treats days without data as unknown", () => {
  const progress = calculateProgress(goal, [], "2026-12-02");
  expect(progress.averageSteps).toBeNull();
  expect(progress.weeks[0]?.days).toEqual([
    { date: "2026-12-01", outcome: "unknown", steps: null },
    { date: "2026-12-02", outcome: "in_progress", steps: null },
  ]);
  const [today] =
    calculateProgress(goal, [{ date: START, status: "in_progress" }], START)
      .weeks[0]?.days ?? [];
  expect(today?.steps).toBeNull();
});
