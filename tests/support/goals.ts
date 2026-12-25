import { beforeEach } from "vitest";
import {
  type GoalEngine,
  openGoalEngine,
  type ProposalInput,
  saveProfile,
} from "../../src/goal-engine/index.js";
import type {
  DailySteps,
  HealthConnector,
  HealthError,
} from "../../src/health-connector/index.js";
import { addDays, datesIn, localDate } from "../../src/shared/dates.js";
import { err, ok } from "../../src/shared/result.js";
import { setUpAdvice, type TestAdvice } from "./advice.js";

export const ADVICE_TEXT = "Aim for 8,000 steps a day.";

export interface TestGoals extends TestAdvice {
  goals: GoalEngine;
  getDailySteps: HealthConnector["getDailySteps"];
  /** Steps for a day, or null if the device was not worn. */
  stepsOn: (date: string) => number | null;
  healthError: HealthError | null;
  /** Every range that was asked for. */
  reads: { from: string; to: string }[];
  /** Runs while the steps are being fetched. */
  whileReading: () => void;
  input: ProposalInput;
  propose(input?: Partial<ProposalInput>): Promise<string>;
  /** Moves the clock to noon, some days from now. */
  passDays(days: number): void;
}

/** A user of 45 with a baseline of 4,000 and one source open to AI clients. */
export function setUpGoals(): TestGoals {
  const t = setUpAdvice() as TestGoals;
  beforeEach(() => {
    t.now = new Date(2026, 11, 24, 12);
    t.stepsOn = () => 4000;
    t.healthError = null;
    t.reads = [];
    t.whileReading = () => {};
    t.getDailySteps = async (range) => {
      t.reads.push(range);
      t.whileReading();
      if (t.healthError) return err(t.healthError);
      const today = localDate(t.now);
      const days = datesIn(range).map((date): DailySteps => {
        const steps = t.stepsOn(date);
        if (steps === null) return { date, status: "not_worn" };
        const status = date === today ? "in_progress" : "recorded";
        return { date, status, steps };
      });
      return ok({ days, asOf: t.now.toISOString(), stale: false });
    };
    t.goals = openGoalEngine({
      db: t.db,
      connector: { getDailySteps: (range) => t.getDailySteps(range) },
      advice: t.advice,
      now: () => t.now,
    });
    t.save("doctor", { text: ADVICE_TEXT });
    t.advice.setAiAccess("doctor", true);
    const profile = { birthYear: 1980, sex: null, needsClinicianAdvice: false };
    saveProfile(t.db, profile, t.now);
    t.input = { adviceId: "1", targetSteps: 8000, targetQuote: ADVICE_TEXT };
    t.propose = async (input = {}) => {
      const proposed = await t.goals.proposeWalkingGoal({
        ...t.input,
        ...input,
      });
      if (!proposed.ok) throw new Error(proposed.error);
      return proposed.value.goalId;
    };
    t.passDays = (days) => {
      const [year = 0, month = 0, day = 0] = addDays(localDate(t.now), days)
        .split("-")
        .map(Number);
      t.now = new Date(year, month - 1, day, 12);
    };
  });
  return t;
}
