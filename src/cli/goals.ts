import type { FullAdvice } from "../advice-kb/index.js";
import {
  explainGoalError,
  type Goal,
  type GoalEngine,
  type GoalError,
  type GoalReview,
  type GoalWarning,
  PROGRESSION_NOTICE,
} from "../goal-engine/index.js";
import type { CliIo } from "./io.js";
import { printable, printableLine } from "./printable.js";

const USAGE = `Usage: npm run cli -- goals <command>

  list
  review [goal-id]
  cancel`;

const WARNINGS: Record<GoalWarning, string> = {
  age_not_addressed:
    "The text mentions an age group, but the proposal does not say which. Check that it includes you.",
  age_not_stated:
    "No age group was found in the text. It may not suit your age.",
  clinical_terms:
    "The text names a disease, symptom or medication. It may not be general advice.",
  author_unconfirmed:
    "The text is from your file. StayHealthy cannot confirm who wrote it.",
};

const ADVICE_STATES: Record<Goal["adviceState"], string | null> = {
  unchanged: null,
  changed: "The advice text has changed since this was proposed.",
  unavailable: "The advice is hidden, or its source is disabled.",
  private: "AI clients cannot read the advice.",
  deleted: "The advice was deleted, and the quotes with it.",
};

const count = (steps: number) => steps.toLocaleString("en-US");

export async function runGoals(
  args: readonly string[],
  io: CliIo,
  goals: GoalEngine,
): Promise<number> {
  const [command, id, ...rest] = args;
  if (command === "list" && id === undefined) return list(io, goals);
  if (command === "review" && rest.length === 0) return review(id, io, goals);
  if (command === "cancel" && id === undefined) return cancel(io, goals);
  io.err(USAGE);
  return 1;
}

function list(io: CliIo, goals: GoalEngine): number {
  const all = goals.listGoals({}, "cli");
  io.out(
    all.length === 0
      ? "No goals yet. Ask your AI client to propose a walking goal from your advice."
      : all.map(summarize).join("\n\n"),
  );
  return 0;
}

function summarize(goal: Goal): string {
  const state = ADVICE_STATES[goal.adviceState];
  return [
    `[${goal.goalId}] ${goal.status}`,
    `  Daily steps, week by week: ${goal.weeklyTargets.map(count).join(", ")}`,
    ...(goal.startDate
      ? [`  Dates: ${goal.startDate} to ${goal.endDate}`]
      : []),
    ...(goal.cancelledOn ? [`  Cancelled: ${goal.cancelledOn}`] : []),
    `  Proposed: ${new Date(goal.proposedAt).toLocaleString()}`,
    ...(goal.advice ? [`  Source: ${printableLine(goal.advice.source)}`] : []),
    ...(state ? [`  Note: ${state}`] : []),
    ...(goal.status === "proposed"
      ? [`  Review it: npm run cli -- goals review ${goal.goalId}`]
      : []),
  ].join("\n");
}

async function review(
  id: string | undefined,
  io: CliIo,
  goals: GoalEngine,
): Promise<number> {
  if (!io.interactive) {
    io.err("Reviewing a goal needs an interactive terminal.");
    return 1;
  }
  const open = goals.listGoals({ status: "proposed" }, "cli");
  const only = open.length === 1 ? open[0]?.goalId : undefined;
  const goalId = id ?? only;
  if (goalId === undefined) {
    io.out(
      open.length === 0
        ? "There are no proposals to review."
        : `${open.map(summarize).join("\n\n")}\n\nChoose one: npm run cli -- goals review <goal-id>`,
    );
    return open.length === 0 ? 0 : 1;
  }
  const found = goals.reviewGoal(goalId);
  if (!found.ok) return fail(io, found.error);
  const { goal } = found.value;
  if (goal.status !== "proposed") return fail(io, "invalid_transition");
  io.out(describe(found.value));

  const canApprove = goal.adviceState === "unchanged";
  const answer = await io.ask(
    canApprove
      ? "\nType approve to start this goal tomorrow, or reject to discard it: "
      : "\nThis can no longer be approved. Type reject to discard it: ",
  );
  const choice = answer.trim().toLowerCase();
  if (choice === "reject") {
    const rejected = goals.rejectGoal(goalId);
    if (!rejected.ok) return fail(io, rejected.error);
    io.out("Rejected.");
    return 0;
  }
  if (choice !== "approve" || !canApprove) {
    io.err("Nothing changed. The proposal is still open.");
    return 1;
  }
  const approved = goals.approveGoal(goalId);
  if (!approved.ok) return fail(io, approved.error);
  const { startDate, endDate } = approved.value;
  io.out(`Approved. The goal runs from ${startDate} to ${endDate}.`);
  return 0;
}

function describe({ goal, item, warnings }: GoalReview): string {
  const state = ADVICE_STATES[goal.adviceState];
  return [
    `Walking goal ${goal.goalId}\n`,
    ...goal.weeklyTargets.map(
      (target, week) => `  Week ${week + 1}: ${count(target)} steps a day`,
    ),
    `\n${goal.explanation}`,
    PROGRESSION_NOTICE,
    ...(goal.advice ? [describeQuotes(goal.advice)] : []),
    ...(item ? [describeItem(item)] : []),
    ...(state ? [`\n${state}`] : []),
    ...(warnings.length > 0
      ? ["\nCheck before you approve:", ...warnings.map(describeWarning)]
      : []),
    "\nStayHealthy checked only that the number is in the text, not that the advice is sound or right for you. This is general information, not medical advice.",
  ].join("\n");
}

function describeQuotes(advice: NonNullable<Goal["advice"]>): string {
  const { ageMin, ageMax, ageQuote } = advice;
  const ages =
    ageMin !== null && ageMax !== null
      ? `${ageMin} to ${ageMax}`
      : ageMin !== null
        ? `${ageMin} and over`
        : ageMax !== null
          ? `up to ${ageMax}`
          : "not given";
  return [
    "\nWhat the AI client took from the text:",
    `  Target: "${printableLine(advice.targetQuote)}"`,
    `  Age group: ${ages}${ageQuote === null ? "" : ` ("${printableLine(ageQuote)}")`}`,
  ].join("\n");
}

function describeItem(item: FullAdvice): string {
  const given = (value: string | null) => printableLine(value ?? "not given");
  return [
    "\nThe full original text:",
    `  Title: ${given(item.title)}`,
    `  Source: ${printableLine(item.source)}`,
    `  Author: ${given(item.author)}`,
    `  Link: ${given(item.url)}`,
    `  Date: ${given(item.publishedAt)}`,
    // The border keeps imported text from passing for StayHealthy's own.
    ...printable(item.text)
      .split("\n")
      .map((line) => `  | ${line}`),
  ].join("\n");
}

const describeWarning = ({ code, words }: GoalReview["warnings"][number]) =>
  `  ! ${WARNINGS[code]}${words.length > 0 ? ` Found: ${words.map(printableLine).join(", ")}` : ""}`;

async function cancel(io: CliIo, goals: GoalEngine): Promise<number> {
  if (!io.interactive) {
    io.err("Cancelling a goal needs an interactive terminal.");
    return 1;
  }
  const [active] = goals.listGoals({ status: "active" }, "cli");
  if (!active) {
    io.out("There is no active goal.");
    return 0;
  }
  io.out(`${summarize(active)}\n\nA cancelled goal cannot be started again.`);
  if ((await io.ask("\nType cancel to end it: ")).trim() !== "cancel") {
    io.err("Nothing changed.");
    return 1;
  }
  const cancelled = goals.cancelGoal(active.goalId);
  if (!cancelled.ok) return fail(io, cancelled.error);
  io.out("Cancelled.");
  return 0;
}

function fail(io: CliIo, error: GoalError): number {
  const { message, nextStep } = explainGoalError(error);
  io.err(`${message}\n${nextStep}`);
  return 1;
}
