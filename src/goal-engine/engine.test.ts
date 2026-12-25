import { describe, expect, it } from "vitest";
import { ADVICE_TEXT, setUpGoals } from "../../tests/support/goals.js";
import type { ProposalInput } from "./engine.js";
import { type Profile, saveProfile } from "./profile.js";

const t = setUpGoals();
const refused = (error: string) => ({ ok: false, error });

const setProfile = (change: Partial<Profile>) =>
  saveProfile(
    t.db,
    { birthYear: 1980, sex: null, needsClinicianAdvice: false, ...change },
    t.now,
  );
const propose = (input: Partial<ProposalInput> = {}) =>
  t.goals.proposeWalkingGoal({ ...t.input, ...input });
const statusOf = (goalId: string) =>
  t.goals.listGoals({}, "cli").find((goal) => goal.goalId === goalId)?.status;

describe("assessWalking", () => {
  it("gives the age and the baseline of the 28 days before today", async () => {
    expect(await t.goals.assessWalking()).toEqual({
      ok: true,
      value: {
        age: 45,
        baseline: { status: "ok", steps: 4000, recordedDays: 28 },
        range: { from: "2026-11-26", to: "2026-12-23" },
        asOf: t.now.toISOString(),
        stale: false,
        blockedBy: [],
      },
    });
  });

  it("lists every reason a goal is not possible", async () => {
    t.db.$client.exec("DELETE FROM profile");
    t.stepsOn = (date) => (date > "2026-12-20" ? 4000 : null);
    expect(await t.goals.assessWalking()).toMatchObject({
      value: {
        age: null,
        baseline: { status: "insufficient_data", recordedDays: 3 },
        blockedBy: ["profile_incomplete", "insufficient_data"],
      },
    });
    setProfile({ needsClinicianAdvice: true });
    expect(await t.goals.assessWalking()).toMatchObject({
      value: { blockedBy: ["needs_clinician_advice", "insufficient_data"] },
    });
  });

  it("passes on a tracker problem", async () => {
    t.healthError = "not_connected";
    expect(await t.goals.assessWalking()).toEqual(refused("not_connected"));
  });
});

it("knows whether the profile is complete", () => {
  expect(t.goals.isProfileComplete()).toBe(true);
  setProfile({ needsClinicianAdvice: true });
  expect(t.goals.isProfileComplete()).toBe(true);
  setProfile({ needsClinicianAdvice: null });
  expect(t.goals.isProfileComplete()).toBe(false);
});

describe("proposeWalkingGoal", () => {
  it("saves a gradual plan that is not active", async () => {
    expect(await propose()).toMatchObject({
      ok: true,
      value: {
        goalId: "1",
        status: "proposed",
        adviceTarget: 8000,
        baselineSteps: 4000,
        baselineDays: 28,
        weeklyTargets: [4500, 5000, 5500, 6000],
        explanation: expect.stringContaining("a step toward 8,000"),
        warnings: ["age_not_stated", "author_unconfirmed"],
        startDate: null,
        adviceState: "unchanged",
        advice: { source: "doctor", targetQuote: ADVICE_TEXT },
      },
    });
    expect(await t.goals.getGoalProgress("1", "cli")).toEqual(
      refused("goal_not_approved"),
    );
  });

  it.each([
    [
      "an altered quote",
      { targetQuote: "Aim for 8000 steps a day." },
      "quote_not_found",
    ],
    ["another number", { targetSteps: 9000 }, "number_not_in_quote"],
    ["a low target", { targetSteps: 999 }, "target_out_of_range"],
    ["a high target", { targetSteps: 20_001 }, "target_out_of_range"],
    ["an unknown item", { adviceId: "99" }, "advice_not_found"],
    ["an age without its quote", { ageMin: 40 }, "quote_not_found"],
    ["an upper age without its quote", { ageMax: 60 }, "quote_not_found"],
    ["an invented age quote", { ageQuote: "over 40" }, "quote_not_found"],
  ])("refuses %s", async (_, input, error) => {
    expect(await propose(input)).toEqual(refused(error));
    expect(t.goals.listGoals({}, "cli")).toEqual([]);
    expect(t.reads).toEqual([]);
  });

  it.each([
    [null, "profile_incomplete"],
    [true, "needs_clinician_advice"],
  ])("is blocked by the safety answer %s", async (answer, error) => {
    setProfile({ needsClinicianAdvice: answer });
    expect(await propose()).toEqual(refused(error));
  });

  it("needs a profile, enough days and a working tracker", async () => {
    t.stepsOn = (date) => (date >= "2026-12-11" ? 4000 : null);
    expect(await propose()).toEqual(refused("insufficient_data"));
    t.healthError = "unavailable";
    expect(await propose()).toEqual(refused("unavailable"));
    t.db.$client.exec("DELETE FROM profile");
    expect(await propose()).toEqual(refused("profile_incomplete"));
  });

  it.each(["disabled", "private", "hidden"])(
    "refuses advice that is %s",
    async (state) => {
      if (state === "disabled") t.advice.setEnabled("doctor", false);
      if (state === "private") t.advice.setAiAccess("doctor", false);
      if (state === "hidden") t.advice.setHidden("1", true);
      expect(await propose()).toEqual(refused("advice_not_found"));
    },
  );

  it("refuses advice the user closed while steps were loading", async () => {
    t.whileReading = () => t.advice.setAiAccess("doctor", false);
    expect(await propose()).toEqual(refused("advice_not_found"));
    expect(t.goals.listGoals({}, "cli")).toEqual([]);
  });

  it("refuses quotes joined from two documents or two sources", async () => {
    t.save("thread", {
      text: "",
      documents: [
        { externalId: null, text: "Walk more." },
        { externalId: null, text: "8,000 steps is good." },
      ],
    });
    t.advice.setAiAccess("thread", true);
    const joined = { adviceId: "2", targetQuote: "more.\n\n8,000 steps" };
    expect(await propose(joined)).toEqual(refused("quote_not_found"));
    expect(await propose({ adviceId: "2" })).toEqual(
      refused("quote_not_found"),
    );
    const single = { adviceId: "2", targetQuote: "8,000 steps is good." };
    expect(await propose(single)).toMatchObject({ ok: true });
  });

  it("refuses a different age group, and warns if the range is left out", async () => {
    const text = "Adults over 60 with diabetes: 8,000 steps a day.";
    t.save("senior", { text, attribution: "platform" });
    t.advice.setAiAccess("senior", true);
    const input = { adviceId: "2", targetQuote: text };
    const ages = { ageMin: 60, ageQuote: "Adults over 60" };

    expect(await propose({ ...input, ...ages })).toEqual(
      refused("age_not_applicable"),
    );
    expect(await propose(input)).toMatchObject({
      value: { warnings: ["age_not_addressed", "clinical_terms"] },
    });
    expect(t.goals.reviewGoal("1")).toMatchObject({
      value: {
        item: { text },
        warnings: [
          { code: "age_not_addressed", words: [expect.stringContaining("60")] },
          { code: "clinical_terms", words: ["diabetes"] },
        ],
      },
    });

    setProfile({ birthYear: 1950 });
    expect(await propose({ ...input, ...ages })).toMatchObject({
      value: { warnings: ["clinical_terms"], advice: ages },
    });
  });

  it("returns the same proposal for the same input that day", async () => {
    const first = await propose();
    t.stepsOn = () => 6000;
    expect(await propose()).toEqual(first);
    expect(t.reads).toHaveLength(1);

    expect(await t.propose({ targetQuote: "8,000 steps" })).toBe("2");
    const ages = { ageMin: 18, ageQuote: "Aim" };
    expect(await t.propose(ages)).toBe("3");
    expect(await t.propose({ ...ages, ageMax: 60 })).toBe("4");
    expect(await t.propose({ ageQuote: "Aim" })).toBe("5");
    t.passDays(1);
    expect(await t.propose()).toBe("6");
  });

  it("makes one proposal when two requests overlap", async () => {
    const ids = await Promise.all([t.propose(), t.propose()]);
    expect(ids).toEqual(["1", "1"]);
  });

  it("makes a new one after a rejection or a text change", async () => {
    await t.propose();
    t.goals.rejectGoal("1");
    expect(await t.propose()).toBe("2");
    t.save("doctor", { text: `${ADVICE_TEXT} Every day.` });
    expect(await t.propose()).toBe("3");
  });
});

describe("approval", () => {
  it("starts tomorrow and lasts 28 days", async () => {
    await t.propose();
    expect(t.goals.approveGoal("1")).toMatchObject({
      ok: true,
      value: {
        status: "active",
        startDate: "2026-12-25",
        endDate: "2027-01-21",
      },
    });
    expect(t.goals.approveGoal("1")).toEqual(refused("invalid_transition"));
    expect(t.goals.rejectGoal("1")).toEqual(refused("invalid_transition"));
  });

  it("does not need AI access", async () => {
    await t.propose();
    t.advice.setAiAccess("doctor", false);
    expect(t.goals.approveGoal("1")).toMatchObject({ ok: true });
  });

  it.each([
    [
      "text",
      () => t.save("doctor", { text: `${ADVICE_TEXT}!` }),
      "advice_changed",
    ],
    [
      "author",
      () => t.save("doctor", { text: ADVICE_TEXT, author: "Someone" }),
      "advice_changed",
    ],
    ["removed source", () => t.advice.remove("doctor"), "advice_changed"],
    [
      "disabled source",
      () => t.advice.setEnabled("doctor", false),
      "advice_not_found",
    ],
    ["hidden item", () => t.advice.setHidden("1", true), "advice_not_found"],
    [
      "safety answer",
      () => setProfile({ needsClinicianAdvice: true }),
      "needs_clinician_advice",
    ],
    [
      "deleted profile",
      () => t.db.$client.exec("DELETE FROM profile"),
      "profile_incomplete",
    ],
  ])("is refused after a change: %s", async (_, change, error) => {
    await t.propose();
    change();
    expect(t.goals.approveGoal("1")).toEqual(refused(error));
    expect(statusOf("1")).toBe("proposed");
    expect(t.goals.rejectGoal("1")).toMatchObject({
      value: { status: "rejected" },
    });
  });

  it("checks the age again", async () => {
    await t.propose({ ageMin: 40, ageQuote: "Aim" });
    setProfile({ birthYear: 1995 });
    expect(t.goals.approveGoal("1")).toEqual(refused("age_not_applicable"));
  });

  it("allows one active goal", async () => {
    await t.propose();
    t.goals.approveGoal("1");
    await t.propose();
    expect(t.goals.approveGoal("2")).toEqual(refused("active_goal_exists"));
    expect(t.goals.cancelGoal("1")).toMatchObject({
      value: { status: "cancelled", cancelledOn: "2026-12-24" },
    });
    expect(t.goals.approveGoal("2")).toMatchObject({ ok: true });
    expect(() =>
      t.db.$client.exec("UPDATE goals SET status = 'active'"),
    ).toThrow(/UNIQUE/);
  });

  it("expires after 7 days", async () => {
    await t.propose();
    t.passDays(7);
    t.now = new Date(t.now.getTime() - 1);
    expect(statusOf("1")).toBe("proposed");
    t.now = new Date(t.now.getTime() + 1);
    expect(t.goals.approveGoal("1")).toEqual(refused("invalid_transition"));
    expect(statusOf("1")).toBe("expired");
  });

  it.each(["0", "7", "x", "1 OR 1", ""])("knows no goal %j", async (id) => {
    expect(t.goals.approveGoal(id)).toEqual(refused("goal_not_found"));
    expect(t.goals.reviewGoal(id)).toEqual(refused("goal_not_found"));
    expect(await t.goals.getGoalProgress(id, "cli")).toEqual(
      refused("goal_not_found"),
    );
  });

  it("cancels only an active goal", async () => {
    await t.propose();
    expect(t.goals.cancelGoal("1")).toEqual(refused("invalid_transition"));
  });
});

describe("what a reader sees of the advice", () => {
  const seen = (audience: "cli" | "ai") => {
    const [goal] = t.goals.listGoals({}, audience);
    return [goal?.adviceState, goal?.advice?.source ?? null];
  };

  it("hides a private source from AI clients only", async () => {
    await t.propose();
    expect(seen("ai")).toEqual(["unchanged", "doctor"]);
    t.advice.setAiAccess("doctor", false);
    expect(seen("ai")).toEqual(["private", null]);
    expect(seen("cli")).toEqual(["unchanged", "doctor"]);
    expect(JSON.stringify(t.goals.listGoals({}, "ai"))).not.toMatch(
      /doctor|Aim for/,
    );
  });

  it("says when the text is changed, unavailable or deleted", async () => {
    await t.propose();
    t.goals.approveGoal("1");
    t.save("doctor", { text: "New text." });
    expect(seen("ai")).toEqual(["changed", "doctor"]);
    t.advice.setEnabled("doctor", false);
    expect(seen("ai")).toEqual(["unavailable", null]);
    expect(seen("cli")).toEqual(["unavailable", "doctor"]);
    expect(t.goals.goalsQuoting("doctor")).toHaveLength(1);
    t.advice.remove("doctor");
    expect(seen("cli")).toEqual(["deleted", null]);
    expect(t.goals.goalsQuoting("doctor")).toEqual([]);
    expect(statusOf("1")).toBe("active");
    expect(t.db.$client.prepare("SELECT * FROM goal_advice").all()).toEqual([]);
  });

  it("keeps the saved warnings when the text is gone", async () => {
    await t.propose();
    t.advice.remove("doctor");
    expect(t.goals.reviewGoal("1")).toMatchObject({
      value: {
        item: null,
        warnings: [
          { code: "age_not_stated", words: [] },
          { code: "author_unconfirmed", words: [] },
        ],
      },
    });
  });
});

it("lists goals newest first and by status", async () => {
  await t.propose();
  t.goals.rejectGoal("1");
  await t.propose();
  const ids = (filter: Parameters<typeof t.goals.listGoals>[0]) =>
    t.goals.listGoals(filter, "cli").map(({ goalId }) => goalId);
  expect(ids({})).toEqual(["2", "1"]);
  expect(ids({ status: "rejected" })).toEqual(["1"]);
});

describe("getGoalProgress", () => {
  const start = async () => {
    await t.propose();
    t.goals.approveGoal("1");
    t.reads = [];
  };

  it("has not started on the day of approval", async () => {
    await start();
    expect(await t.goals.getGoalProgress("1", "ai")).toMatchObject({
      value: { asOf: null, met: 0, weeks: { length: 4 } },
    });
    expect(t.reads).toEqual([]);
  });

  it("reads only the goal's days and completes after the last", async () => {
    await start();
    t.stepsOn = () => 5000;
    t.passDays(28);
    expect(await t.goals.getGoalProgress("1", "ai")).toMatchObject({
      value: { goal: { status: "active" }, met: 14, missed: 13 },
    });
    t.passDays(10);
    expect(await t.goals.getGoalProgress("1", "ai")).toMatchObject({
      value: {
        goal: { status: "completed" },
        met: 14,
        missed: 14,
        averageSteps: 5000,
        weeks: [
          { outcome: "met" },
          { outcome: "met" },
          { outcome: "missed" },
          { outcome: "missed" },
        ],
      },
    });
    expect(t.reads.at(-1)).toEqual({ from: "2026-12-25", to: "2027-01-21" });
  });

  it("stops at the day the goal was cancelled", async () => {
    await start();
    t.passDays(3);
    t.goals.cancelGoal("1");
    t.passDays(20);
    expect(await t.goals.getGoalProgress("1", "ai")).toMatchObject({
      value: { goal: { status: "cancelled" }, met: 0, missed: 2 },
    });
    expect(t.reads.at(-1)).toEqual({ from: "2026-12-25", to: "2026-12-27" });
  });

  it("does not show a source that was closed during the read", async () => {
    await start();
    t.passDays(2);
    t.whileReading = () => t.advice.setAiAccess("doctor", false);
    expect(await t.goals.getGoalProgress("1", "ai")).toMatchObject({
      value: { goal: { adviceState: "private", advice: null } },
    });
    t.whileReading = () => t.db.$client.exec("DELETE FROM goals");
    expect(await t.goals.getGoalProgress("1", "ai")).toEqual(
      refused("goal_not_found"),
    );
  });

  it("passes on a tracker problem", async () => {
    await start();
    t.passDays(2);
    t.healthError = "reauth_required";
    expect(await t.goals.getGoalProgress("1", "ai")).toEqual(
      refused("reauth_required"),
    );
  });
});

it("keeps 28 whole days across a daylight-saving change", async () => {
  // Clocks change in March in both the US and Europe.
  t.now = new Date(2027, 2, 5, 23, 59);
  await t.propose();
  expect(t.goals.approveGoal("1")).toMatchObject({
    value: { startDate: "2027-03-06", endDate: "2027-04-02" },
  });
  t.now = new Date(2027, 3, 2, 23, 59);
  expect(statusOf("1")).toBe("active");
  t.now = new Date(2027, 3, 3, 0, 0);
  expect(statusOf("1")).toBe("completed");
});
