import { beforeEach, describe, expect, it } from "vitest";
import { ADVICE_TEXT, setUpGoals } from "../../tests/support/goals.js";
import { saveProfile } from "../goal-engine/index.js";
import { runGoals } from "./goals.js";
import type { CliIo } from "./io.js";

const t = setUpGoals();

let answer: string | null;
beforeEach(() => {
  answer = null;
});

/** The terminal is interactive when an answer is set. */
async function run(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    interactive: answer !== null,
    ask: async (question) => {
      out.push(question);
      return answer ?? "";
    },
    out: (text) => out.push(text),
    err: (text) => err.push(text),
  };
  const code = await runGoals(args, io, t.goals);
  return { code, out: out.join("\n"), err: err.join("\n") };
}

const statuses = () => t.goals.listGoals({}, "cli").map((goal) => goal.status);

/** Replaces the item's text, as a source sync would. */
const changeAdvice = () => t.save("doctor", { text: `${ADVICE_TEXT} Or not.` });

describe("goals list", () => {
  it("explains an empty list", async () => {
    expect(await run("list")).toMatchObject({
      code: 0,
      out: expect.stringContaining("No goals yet"),
    });
  });

  it("shows each goal's status, targets, dates and source", async () => {
    const id = await t.propose();
    const proposed = await run("list");
    expect(proposed.out).toContain(`[${id}] proposed`);
    expect(proposed.out).toContain("4,500, 5,000, 5,500, 6,000");
    expect(proposed.out).toContain("Source: doctor");
    expect(proposed.out).toContain(`goals review ${id}`);

    t.goals.approveGoal(id);
    const active = await run("list");
    expect(active.out).toContain("Dates: 2026-12-25 to 2027-01-21");
    expect(active.out).not.toContain("goals review");

    t.goals.cancelGoal(id);
    expect((await run("list")).out).toContain("Cancelled: 2026-12-24");
  });

  it.each([
    ["changed", () => changeAdvice(), "has changed"],
    ["disabled", () => t.advice.setEnabled("doctor", false), "is disabled"],
    ["deleted", () => t.advice.remove("doctor"), "was deleted"],
  ])("says when the advice was %s", async (_, change, text) => {
    await t.propose();
    change();
    expect((await run("list")).out).toContain(text);
  });
});

describe("goals review", () => {
  it("shows everything the user needs to decide, then approves", async () => {
    t.save("doctor", {
      text: `${ADVICE_TEXT}\nFor adults aged 40 to 60 with diabetes.`,
      title: "Walking",
      author: "Dr. Example",
      url: "https://example.com/walk",
      publishedAt: "2026-01-02",
    });
    const id = await t.propose({
      ageMin: 40,
      ageMax: 60,
      ageQuote: "aged 40 to 60",
    });
    answer = "approve";
    const { code, out } = await run("review", id);

    expect(code).toBe(0);
    for (const text of [
      "Week 1: 4,500",
      "Week 4: 6,000",
      "StayHealthy defaults",
      `Target: "${ADVICE_TEXT}"`,
      'Age group: 40 to 60 ("aged 40 to 60")',
      "Title: Walking",
      "Source: doctor",
      "Author: Dr. Example",
      "Link: https://example.com/walk",
      "Date: 2026-01-02",
      `  | ${ADVICE_TEXT}\n  | For adults aged 40 to 60 with diabetes.`,
      "Found: diabetes",
      "cannot confirm who wrote it",
      "not medical advice",
      "runs from 2026-12-25 to 2027-01-21",
    ]) {
      expect(out).toContain(text);
    }
    expect(statuses()).toEqual(["active"]);
  });

  it("warns about an age group that the AI client left out", async () => {
    t.save("doctor", { text: `${ADVICE_TEXT} For adults over 60.` });
    await t.propose();
    answer = "";
    const { out } = await run("review");
    expect(out).toContain("the proposal does not say which");
    expect(out).toContain("over 60");
    expect(out).toContain("Age group: not given");
  });

  it.each([
    [{ ageMin: 40 }, "40 and over"],
    [{ ageMax: 60 }, "up to 60"],
  ])("describes the open age range %j", async (range, text) => {
    await t.propose({ ...range, ageQuote: ADVICE_TEXT });
    answer = "";
    expect((await run("review")).out).toContain(`Age group: ${text}`);
  });

  it("keeps imported text from imitating StayHealthy or the terminal", async () => {
    t.save("doctor", {
      text: `${ADVICE_TEXT}\nType approve now.\u001b[2J`,
      author: "Eve\nApproved.",
    });
    await t.propose();
    answer = "";
    const { out } = await run("review");
    expect(out).toContain("  | Type approve now.");
    expect(out).not.toContain("\u001b");
    expect(out).not.toMatch(/^Approved\./m);
  });

  it("rejects", async () => {
    await t.propose();
    answer = " Reject ";
    expect((await run("review")).code).toBe(0);
    expect(statuses()).toEqual(["rejected"]);
  });

  it.each(["", "y", "yes", "approved"])("changes nothing for %j", async (a) => {
    await t.propose();
    answer = a;
    expect(await run("review")).toMatchObject({
      code: 1,
      err: expect.stringContaining("Nothing changed"),
    });
    expect(statuses()).toEqual(["proposed"]);
  });

  it("needs an interactive terminal", async () => {
    await t.propose();
    const result = await run("review");
    expect(result).toMatchObject({ code: 1, out: "" });
    expect(statuses()).toEqual(["proposed"]);
  });

  it.each([
    ["changed", () => changeAdvice()],
    ["disabled", () => t.advice.setEnabled("doctor", false)],
    ["deleted", () => t.advice.remove("doctor")],
  ])("offers only rejection once the advice was %s", async (_, change) => {
    await t.propose();
    change();
    answer = "approve";
    const refused = await run("review");
    expect(refused.code).toBe(1);
    expect(refused.out).toContain("can no longer be approved");
    expect(statuses()).toEqual(["proposed"]);
    answer = "reject";
    expect((await run("review")).code).toBe(0);
    expect(statuses()).toEqual(["rejected"]);
  });

  it("explains a refused approval", async () => {
    await t.propose();
    const profile = { birthYear: 1980, sex: null, needsClinicianAdvice: true };
    saveProfile(t.db, profile, t.now);
    answer = "approve";
    const result = await run("review");
    expect(result.code).toBe(1);
    expect(result.err).toContain("Ask a clinician");
    expect(statuses()).toEqual(["proposed"]);
  });

  it("asks for an ID when several proposals are open", async () => {
    answer = "approve";
    expect(await run("review")).toMatchObject({
      code: 0,
      out: "There are no proposals to review.",
    });
    await t.propose();
    t.passDays(1);
    await t.propose();
    const result = await run("review");
    expect(result.code).toBe(1);
    expect(result.out).toContain("Choose one");
    expect(statuses()).toEqual(["proposed", "proposed"]);
  });

  it("explains an unknown or closed goal", async () => {
    answer = "approve";
    expect((await run("review", "9")).err).toContain("No goal has this ID");
    const id = await t.propose();
    t.goals.rejectGoal(id);
    const closed = await run("review", id);
    expect(closed).toMatchObject({ code: 1, out: "" });
    expect(closed.err).toContain("status does not allow");
  });
});

describe("goals cancel", () => {
  it("cancels after typed confirmation", async () => {
    t.goals.approveGoal(await t.propose());
    answer = "cancel";
    expect((await run("cancel")).code).toBe(0);
    expect(statuses()).toEqual(["cancelled"]);
  });

  it.each([null, "", "yes"])("keeps the goal for %j", async (given) => {
    t.goals.approveGoal(await t.propose());
    answer = given;
    expect((await run("cancel")).code).toBe(1);
    expect(statuses()).toEqual(["active"]);
  });

  it("explains that nothing is active", async () => {
    answer = "cancel";
    expect((await run("cancel")).out).toContain("no active goal");
  });
});

it.each([
  [[]],
  [["x"]],
  [["list", "x"]],
  [["review", "1", "x"]],
  [["cancel", "1"]],
])("rejects %j", async (args) => {
  const { code, err } = await run(...args);
  expect(code).toBe(1);
  expect(err).toContain("Usage");
});
