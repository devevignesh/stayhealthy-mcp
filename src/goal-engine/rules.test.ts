import { describe, expect, it } from "vitest";
import type { DailySteps } from "../health-connector/index.js";
import {
  calculateBaseline,
  checkProfile,
  explainTargets,
  isAgeInRange,
  isTargetInRange,
  weeklyTargets,
} from "./rules.js";

const recorded = (...steps: number[]): DailySteps[] =>
  steps.map((value) => ({
    date: "2026-12-01",
    status: "recorded",
    steps: value,
  }));
const unknown = (status: "not_worn" | "not_synced"): DailySteps => ({
  date: "2026-12-01",
  status,
});

describe("calculateBaseline", () => {
  it.each([
    [13, { status: "insufficient_data", recordedDays: 13 }],
    [14, { status: "ok", steps: 4000, recordedDays: 14 }],
  ])("with %i recorded days", (count, expected) => {
    expect(calculateBaseline(recorded(...Array(count).fill(4000)))).toEqual(
      expected,
    );
  });

  it("takes the median and rounds down to 100", () => {
    const low = Array(7).fill(1000);
    expect(
      calculateBaseline(recorded(4199, ...low, ...Array(7).fill(90000))),
    ).toMatchObject({ steps: 4100, recordedDays: 15 });
    // Halfway between 4,000 and 4,398 is 4,199.
    expect(
      calculateBaseline(
        recorded(...Array(7).fill(4398), ...Array(7).fill(4000)),
      ),
    ).toMatchObject({ steps: 4100 });
    expect(calculateBaseline(recorded(...Array(14).fill(0)))).toMatchObject({
      steps: 0,
    });
  });

  it("is not lowered by unknown days or today", () => {
    const days = recorded(...Array(14).fill(4000));
    const more: DailySteps[] = [
      ...Array(7).fill(unknown("not_worn")),
      ...Array(6).fill(unknown("not_synced")),
      { date: "2026-12-02", status: "in_progress", steps: 10 },
    ];
    expect(calculateBaseline([...days, ...more])).toEqual(
      calculateBaseline(days),
    );
  });
});

describe("weeklyTargets", () => {
  it.each([
    [4000, 8000, [4500, 5000, 5500, 6000]],
    [7000, 8000, [7500, 8000, 8000, 8000]],
    [7900, 8000, [8000, 8000, 8000, 8000]],
    [8000, 8000, [8000, 8000, 8000, 8000]],
    [12000, 8000, [8000, 8000, 8000, 8000]],
    [0, 1000, [500, 1000, 1000, 1000]],
  ])("from %i toward %i", (baseline, target, expected) => {
    expect(weeklyTargets(baseline, target)).toEqual(expected);
  });

  it("never falls, jumps by over 500 or passes the target", () => {
    for (let baseline = 0; baseline <= 25_000; baseline += 100) {
      for (let target = 1000; target <= 20_000; target += 370) {
        const weeks = weeklyTargets(baseline, target);
        expect(weeks).toHaveLength(4);
        let previous = Math.min(baseline, target);
        for (const week of weeks) {
          const isSafe =
            week >= previous && week - previous <= 500 && week <= target;
          if (!isSafe) expect({ baseline, target, weeks }).toBe("safe");
          previous = week;
        }
      }
    }
  });
});

it.each([
  [999, false],
  [1000, true],
  [20_000, true],
  [20_001, false],
  [5000.5, false],
  [Number.NaN, false],
])("target %d in range: %s", (target, expected) => {
  expect(isTargetInRange(target)).toBe(expected);
});

it.each([
  [59, 60, null, false],
  [60, 60, null, true],
  [64, null, 64, true],
  [65, null, 64, false],
  [35, null, null, true],
  [40, 50, 30, false],
])("age %i from %s to %s: %s", (age, min, max, expected) => {
  expect(isAgeInRange(age, min, max)).toBe(expected);
});

it.each([
  [null, "profile_incomplete"],
  [{ needsClinicianAdvice: null }, "profile_incomplete"],
  [{ needsClinicianAdvice: true }, "needs_clinician_advice"],
  [{ needsClinicianAdvice: false }, null],
])("profile %j gives %s", (answer, expected) => {
  expect(
    checkProfile(answer && { birthYear: 1980, sex: null, ...answer }),
  ).toBe(expected);
});

describe("explainTargets", () => {
  const explain = (baselineSteps: number, adviceTarget: number) =>
    explainTargets({
      baselineSteps,
      adviceTarget,
      baselineDays: 20,
      weeklyTargets: weeklyTargets(baselineSteps, adviceTarget),
    });

  it("says week 4 is only a step toward a distant target", () => {
    expect(explain(4000, 8000)).toContain(
      "Week 4 is a step toward 8,000, not the target itself.",
    );
  });
  it("says when the target is reached", () => {
    expect(explain(7000, 8000)).toContain("reaches 8,000 in week 2");
  });
  it("does not suggest walking less", () => {
    expect(explain(12_000, 8000)).toContain("no reason to walk less");
  });
});
