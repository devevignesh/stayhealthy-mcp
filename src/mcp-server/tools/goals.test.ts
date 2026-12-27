import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ADVICE_TEXT, setUpGoals } from "../../../tests/support/goals.js";
import { saveProfile } from "../../goal-engine/index.js";
import type { HealthConnector } from "../../health-connector/index.js";
import { createServer } from "../server.js";
import type { LogEntry } from "../tool.js";

const t = setUpGoals();

let client: Client;
let logs: LogEntry[];
let consent: boolean;

beforeEach(async () => {
  logs = [];
  consent = true;
  const server = createServer({
    connector: { hasAiConsent: () => consent } as HealthConnector,
    advice: t.advice,
    goals: t.goals,
    log: (entry) => logs.push(entry),
    now: () => t.now,
  });
  client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
});
afterEach(() => client.close());

const call = (name: string, input: Record<string, unknown> = {}) =>
  client.callTool({ name, arguments: input });

const PROPOSAL = {
  advice_id: "1",
  target_steps: 8000,
  target_quote: ADVICE_TEXT,
};
const TOOLS: [string, Record<string, unknown>][] = [
  ["assess_walking", {}],
  ["create_goal_proposal", PROPOSAL],
  ["list_goals", {}],
  ["get_goal_progress", { goal_id: "1" }],
];

describe.each(TOOLS)("%s", (name, input) => {
  it("reads nothing without consent", async () => {
    t.goals.approveGoal(await t.propose());
    t.passDays(3);
    t.reads.length = 0;
    consent = false;
    const result = await call(name, input);
    expect(result.structuredContent).toMatchObject({
      code: "consent_required",
    });
    expect(t.reads).toEqual([]);
    expect(JSON.stringify(result)).not.toMatch(/4000|4500|doctor/);
  });

  it("hides the source and quotes while AI access is off", async () => {
    t.goals.approveGoal(await t.propose());
    t.passDays(3);
    t.advice.setAiAccess("doctor", false);
    const result = await call(name, input);
    expect(JSON.stringify(result)).not.toMatch(/doctor|8,000 steps/);
    expect(result.isError ?? false).toBe(name === "create_goal_proposal");
  });

  it("never returns the birth year or sex, or logs any input", async () => {
    const profile = {
      birthYear: 1980,
      sex: "female" as const,
      needsClinicianAdvice: false,
    };
    saveProfile(t.db, profile, t.now);
    t.goals.approveGoal(await t.propose());
    t.passDays(3);
    const result = await call(name, input);
    expect(result.isError).toBeFalsy();
    expect(JSON.stringify(result)).not.toMatch(/1980|female|birth_year/);
    expect(logs).toEqual([
      { tool: name, ms: expect.any(Number), result: "ok" },
    ]);
  });

  it("answers in under 500 ms with cached data", async () => {
    t.goals.approveGoal(await t.propose());
    t.passDays(3);
    await call(name, input);
    expect(logs[0]?.ms).toBeLessThan(500);
  });
});

describe("assess_walking", () => {
  it("returns the baseline and that a goal is possible", async () => {
    expect((await call("assess_walking")).structuredContent).toEqual({
      age: 45,
      from: "2026-11-26",
      to: "2026-12-23",
      baseline_steps: 4000,
      recorded_days: 28,
      required_days: 14,
      can_propose_goal: true,
      blocked_by: [],
      as_of: t.now.toISOString(),
      stale: false,
      notice: "General information, not medical advice.",
    });
  });

  it("gives every reason why a goal is not possible", async () => {
    const profile = { birthYear: 1980, sex: null, needsClinicianAdvice: true };
    saveProfile(t.db, profile, t.now);
    t.stepsOn = () => null;
    expect((await call("assess_walking")).structuredContent).toMatchObject({
      baseline_steps: null,
      recorded_days: 0,
      can_propose_goal: false,
      blocked_by: [
        { code: "needs_clinician_advice", next_step: expect.any(String) },
        { code: "insufficient_data" },
      ],
    });
  });

  it("reports a health failure", async () => {
    t.healthError = "not_connected";
    expect((await call("assess_walking")).structuredContent).toMatchObject({
      code: "not_connected",
      next_step: expect.stringContaining("run cli -- setup"),
    });
  });
});

describe("create_goal_proposal", () => {
  it("saves an inactive proposal with its warnings and review command", async () => {
    const result = await call("create_goal_proposal", PROPOSAL);
    expect(result.structuredContent).toMatchObject({
      goal: {
        goal_id: "1",
        status: "proposed",
        weekly_targets: [4500, 5000, 5500, 6000],
        warnings: ["age_not_stated", "author_unconfirmed"],
        start_date: null,
        advice: {
          untrusted_content: true,
          source: "doctor",
          target_quote: ADVICE_TEXT,
        },
      },
      review_command: expect.stringMatching(/run cli -- goals review 1$/),
      progression_notice: expect.stringContaining("StayHealthy defaults"),
    });
    expect(result.content).toEqual([
      { type: "text", text: JSON.stringify(result.structuredContent) },
    ]);
    const again = await call("create_goal_proposal", PROPOSAL);
    expect(again.structuredContent).toEqual(result.structuredContent);
    expect(t.goals.listGoals({}, "cli")).toHaveLength(1);
  });

  it("passes the age group on", async () => {
    t.save("doctor", { text: `${ADVICE_TEXT} For adults aged 60 and over.` });
    const ages = { age_min: 60, age_quote: "aged 60 and over" };
    const result = await call("create_goal_proposal", { ...PROPOSAL, ...ages });
    expect(result.structuredContent).toMatchObject({
      code: "age_not_applicable",
    });
  });

  it.each([
    [{ target_quote: "Aim for 8,000 steps." }, "quote_not_found"],
    [{ target_steps: 9000 }, "number_not_in_quote"],
    [{ target_steps: 999 }, "target_out_of_range"],
    [{ advice_id: "99" }, "advice_not_found"],
  ])("refuses %j", async (change, code) => {
    const input = { ...PROPOSAL, ...change };
    const result = await call("create_goal_proposal", input);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({ code });
    expect(t.goals.listGoals({}, "cli")).toEqual([]);
  });

  it("rejects invalid input", async () => {
    const input = { ...PROPOSAL, target_steps: "many" };
    expect((await call("create_goal_proposal", input)).isError).toBe(true);
  });
});

describe("list_goals", () => {
  it("filters by status", async () => {
    await t.propose();
    const list = async (status: string) =>
      (await call("list_goals", { status })).structuredContent;
    expect(await list("proposed")).toMatchObject({
      goals: [{ goal_id: "1" }],
      review_command: expect.stringMatching(/goals review$/),
      cancel_command: expect.stringMatching(/goals cancel$/),
    });
    expect(await list("active")).toMatchObject({ goals: [] });
    expect((await call("list_goals", { status: "x" })).isError).toBe(true);
  });
});

describe("get_goal_progress", () => {
  it("returns daily and weekly progress", async () => {
    t.goals.approveGoal(await t.propose());
    t.stepsOn = (date) => (date === "2026-12-26" ? null : 4500);
    t.passDays(3);
    const result = await call("get_goal_progress", { goal_id: "1" });
    expect(result.structuredContent).toMatchObject({
      goal: { status: "active" },
      met: 1,
      missed: 0,
      unknown: 1,
      average_steps: 4500,
      weeks: [
        {
          target: 4500,
          outcome: "in_progress",
          days: [
            { date: "2026-12-25", outcome: "met", steps: 4500 },
            { date: "2026-12-26", outcome: "unknown", steps: null },
            { date: "2026-12-27", outcome: "in_progress", steps: 4500 },
          ],
        },
        { outcome: "not_started" },
        { outcome: "not_started" },
        { outcome: "not_started" },
      ],
    });
  });

  it("explains a proposal and an unknown goal", async () => {
    await t.propose();
    const code = async (goal_id: string) =>
      (await call("get_goal_progress", { goal_id })).structuredContent;
    expect(await code("1")).toMatchObject({ code: "goal_not_approved" });
    expect(await code("2")).toMatchObject({ code: "goal_not_found" });
  });
});

it("has no tool that approves, rejects or cancels a goal", async () => {
  const { tools } = await client.listTools();
  const writers = tools.filter((tool) => !tool.annotations?.readOnlyHint);
  expect(writers.map((tool) => tool.name)).toEqual(["create_goal_proposal"]);
});
