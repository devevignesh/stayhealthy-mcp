import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  GOAL_STATUSES,
  GOAL_WARNINGS,
  type Goal,
  type GoalError,
  type GoalProgress,
  MIN_RECORDED_DAYS,
  PROGRESSION_NOTICE,
  type WalkingAssessment,
} from "../../goal-engine/index.js";
import { cliCommand } from "../../shared/project.js";
import { goalFailure } from "../errors.js";
import { NOTICE, notice, untrusted } from "../notice.js";
import { runPersonalDataTool } from "../personal-data-tool.js";
import type { ServerDeps } from "../server.js";
import type { ToolOutcome } from "../tool.js";

const APPROVAL =
  "Only the user can approve, reject or cancel a goal, in their own terminal. Give them the command. Do not run it for them.";
const DEFAULTS =
  "The weekly steps are StayHealthy defaults, so never present them as the source's advice.";

const date = z.string().describe("Local calendar day, YYYY-MM-DD.");
const stale = z
  .boolean()
  .describe("True if Google could not be reached to refresh the data.");
const asOf = z.string().describe("UTC. When the data was fetched from Google.");
const progression = z.literal(PROGRESSION_NOTICE);

const goalSchema = z.object({
  goal_id: z.string(),
  status: z
    .enum(GOAL_STATUSES)
    .describe("A proposed goal is not active until the user approves it."),
  advice_target: z.int().describe("The daily steps the advice states."),
  baseline_steps: z.int(),
  baseline_recorded_days: z.int(),
  weekly_targets: z.array(z.int()).describe("Daily steps for each week."),
  explanation: z.string(),
  warnings: z
    .array(z.enum(GOAL_WARNINGS))
    .describe(
      "Tell the user about each one. age_not_addressed: the text mentions an age group that the proposal left out. age_not_stated: no age group was found. clinical_terms: the text names a disease, symptom or medication. author_unconfirmed: nobody has checked who wrote it.",
    ),
  proposed_at: z.string(),
  start_date: date.nullable(),
  end_date: date.nullable(),
  cancelled_on: date.nullable(),
  advice_state: z
    .enum(["unchanged", "changed", "unavailable", "private", "deleted"])
    .describe(
      "The advice since the proposal. unavailable: hidden or its source is disabled. private: the user has not opened its source to AI clients.",
    ),
  advice: z
    .object({
      untrusted_content: untrusted,
      advice_id: z.string(),
      source: z.string(),
      target_quote: z.string(),
      age_min: z.int().nullable(),
      age_max: z.int().nullable(),
      age_quote: z.string().nullable(),
    })
    .nullable()
    .describe("Null if AI clients cannot read the advice."),
});

const assessSchema = z.object({
  age: z
    .int()
    .nullable()
    .describe("Worked out from the birth year, so it can be one year low."),
  from: date,
  to: date,
  baseline_steps: z
    .int()
    .nullable()
    .describe("Median steps on recorded days, rounded down to a hundred."),
  recorded_days: z.int(),
  required_days: z.int(),
  can_propose_goal: z.boolean(),
  blocked_by: z.array(
    z.object({ code: z.string(), message: z.string(), next_step: z.string() }),
  ),
  as_of: asOf,
  stale,
  notice,
});

const proposalSchema = z.object({
  goal: goalSchema,
  review_command: z
    .string()
    .describe("The user runs this in their own terminal to decide."),
  progression_notice: progression,
  notice,
});

const listSchema = z.object({
  goals: z.array(goalSchema).describe("Newest first."),
  review_command: z
    .string()
    .describe("The user runs this to approve or reject a proposal."),
  cancel_command: z
    .string()
    .describe("The user runs this to end the active goal."),
  progression_notice: progression,
  notice,
});

const counts = { met: z.int(), missed: z.int(), unknown: z.int() };
const progressSchema = z.object({
  goal: goalSchema,
  ...counts,
  average_steps: z.int().nullable().describe("Steps per recorded day."),
  weeks: z.array(
    z.object({
      week: z.int(),
      from: date,
      to: date,
      target: z.int(),
      outcome: z
        .enum([
          "met",
          "missed",
          "insufficient_data",
          "in_progress",
          "not_started",
        ])
        .describe(
          "insufficient_data: too many unknown days to tell. In a cancelled goal, in_progress means the week was not finished.",
        ),
      ...counts,
      days: z.array(
        z.object({
          date,
          outcome: z
            .enum(["met", "missed", "unknown", "in_progress"])
            .describe("in_progress: the steps are a running total."),
          steps: z.number().nullable(),
        }),
      ),
    }),
  ),
  as_of: asOf.nullable(),
  stale,
  progression_notice: progression,
  notice,
});

export function registerGoalTools(server: McpServer, deps: ServerDeps): void {
  const { goals } = deps;

  server.registerTool(
    "assess_walking",
    {
      title: "Walking assessment",
      description: `Returns the user's age, their usual daily steps over the last 28 full days, and whether a walking goal can be proposed. Use it before create_goal_proposal. If blocked_by is not empty, explain why and do not suggest a goal of your own. ${NOTICE}`,
      outputSchema: assessSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    () =>
      runPersonalDataTool("assess_walking", deps, async () => {
        const assessed = await goals.assessWalking();
        return assessed.ok
          ? success(toAssessment(assessed.value))
          : failure(assessed.error);
      }),
  );

  server.registerTool(
    "create_goal_proposal",
    {
      title: "Propose a walking goal",
      description: `Saves a proposal for a 4-week walking goal, based on a daily step target in one piece of the user's own advice. Read the full text with get_advice first. Use only general advice, never advice about a disease, symptom or medication. Never combine sources or use a number the text does not recommend. If the text states an age group anywhere, you must submit it. Then show the user the targets, the quote, its source and every warning. The proposal is not active. ${APPROVAL} ${DEFAULTS}`,
      inputSchema: z.object({
        advice_id: z.string().max(20).describe("From search_health_advice."),
        target_steps: z
          .int()
          .describe(
            "The daily steps the text recommends. Use the lower number of a range.",
          ),
        target_quote: z
          .string()
          .max(1000)
          .describe("The exact words that contain the number."),
        age_min: z.int().min(0).max(150).optional(),
        age_max: z.int().min(0).max(150).optional(),
        age_quote: z
          .string()
          .max(1000)
          .optional()
          .describe("The exact words that state the age group."),
      }),
      outputSchema: proposalSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    (input) =>
      runPersonalDataTool("create_goal_proposal", deps, async () => {
        const proposed = await goals.proposeWalkingGoal({
          adviceId: input.advice_id,
          targetSteps: input.target_steps,
          targetQuote: input.target_quote,
          ageMin: input.age_min,
          ageMax: input.age_max,
          ageQuote: input.age_quote,
        });
        if (!proposed.ok) return failure(proposed.error);
        const value: z.infer<typeof proposalSchema> = {
          goal: toGoal(proposed.value),
          review_command: cliCommand(`goals review ${proposed.value.goalId}`),
          progression_notice: PROGRESSION_NOTICE,
          notice: NOTICE,
        };
        return success(value);
      }),
  );

  server.registerTool(
    "list_goals",
    {
      title: "Walking goals",
      description: `Lists the user's walking goals and proposals. ${APPROVAL} ${DEFAULTS}`,
      inputSchema: z.object({ status: z.enum(GOAL_STATUSES).optional() }),
      outputSchema: listSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ status }) =>
      runPersonalDataTool("list_goals", deps, async () => {
        const value: z.infer<typeof listSchema> = {
          goals: goals.listGoals(status ? { status } : {}, "ai").map(toGoal),
          review_command: cliCommand("goals review"),
          cancel_command: cliCommand("goals cancel"),
          progression_notice: PROGRESSION_NOTICE,
          notice: NOTICE,
        };
        return success(value);
      }),
  );

  server.registerTool(
    "get_goal_progress",
    {
      title: "Walking goal progress",
      description: `Returns daily and weekly progress for a goal the user approved. A week is met with 5 met days. Unknown days have no data, so never describe them as missed or inactive. ${DEFAULTS}`,
      inputSchema: z.object({
        goal_id: z.string().max(20).describe("From list_goals."),
      }),
      outputSchema: progressSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ goal_id }) =>
      runPersonalDataTool("get_goal_progress", deps, async () => {
        const progress = await goals.getGoalProgress(goal_id, "ai");
        return progress.ok
          ? success(toProgress(progress.value))
          : failure(progress.error);
      }),
  );
}

/** The text is JSON too, so clients that read only text see the same marks. */
const success = (value: Record<string, unknown>): ToolOutcome => ({
  ok: true,
  value,
  text: JSON.stringify(value),
});

const failure = (error: GoalError): ToolOutcome => ({
  ok: false,
  error: goalFailure(error),
});

function toAssessment(
  assessment: WalkingAssessment,
): z.infer<typeof assessSchema> {
  const { age, baseline, range, blockedBy } = assessment;
  return {
    age,
    ...range,
    baseline_steps: baseline.status === "ok" ? baseline.steps : null,
    recorded_days: baseline.recordedDays,
    required_days: MIN_RECORDED_DAYS,
    can_propose_goal: blockedBy.length === 0,
    blocked_by: blockedBy.map(goalFailure),
    as_of: assessment.asOf,
    stale: assessment.stale,
    notice: NOTICE,
  };
}

function toGoal(goal: Goal): z.infer<typeof goalSchema> {
  const { advice } = goal;
  return {
    goal_id: goal.goalId,
    status: goal.status,
    advice_target: goal.adviceTarget,
    baseline_steps: goal.baselineSteps,
    baseline_recorded_days: goal.baselineDays,
    weekly_targets: goal.weeklyTargets,
    explanation: goal.explanation,
    warnings: goal.warnings,
    proposed_at: goal.proposedAt,
    start_date: goal.startDate,
    end_date: goal.endDate,
    cancelled_on: goal.cancelledOn,
    advice_state: goal.adviceState,
    advice: advice && {
      untrusted_content: true,
      advice_id: advice.adviceId,
      source: advice.source,
      target_quote: advice.targetQuote,
      age_min: advice.ageMin,
      age_max: advice.ageMax,
      age_quote: advice.ageQuote,
    },
  };
}

function toProgress(progress: GoalProgress): z.infer<typeof progressSchema> {
  const { goal, met, missed, unknown, weeks } = progress;
  return {
    goal: toGoal(goal),
    met,
    missed,
    unknown,
    average_steps: progress.averageSteps,
    weeks,
    as_of: progress.asOf,
    stale: progress.stale,
    progression_notice: PROGRESSION_NOTICE,
    notice: NOTICE,
  };
}
