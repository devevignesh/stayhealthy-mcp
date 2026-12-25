import {
  type Explanation,
  explainHealthError,
  type HealthError,
} from "../health-connector/index.js";
import { cliCommand } from "../shared/project.js";
import { MIN_RECORDED_DAYS } from "./rules.js";

export type GoalError =
  | HealthError
  | "profile_incomplete"
  | "needs_clinician_advice"
  | "insufficient_data"
  | "advice_not_found"
  | "advice_changed"
  | "quote_not_found"
  | "number_not_in_quote"
  | "target_out_of_range"
  | "age_not_applicable"
  | "goal_not_found"
  | "goal_not_approved"
  | "active_goal_exists"
  | "invalid_transition";

/** Plain wording for the user, shared by the CLI and the MCP tools. */
export function explainGoalError(error: GoalError): Explanation {
  switch (error) {
    case "profile_incomplete":
      return {
        message:
          "The profile is missing, or its safety question is unanswered.",
        nextStep: `The user can fill it in with: ${cliCommand("profile set")}`,
      };
    case "needs_clinician_advice":
      return {
        message:
          "The profile says that a clinician limited physical activity, or that walking may be unsafe. StayHealthy does not propose goals in that case.",
        nextStep: "Ask a clinician how much walking is safe.",
      };
    case "insufficient_data":
      return {
        message: `Fewer than ${MIN_RECORDED_DAYS} of the last 28 days have recorded steps.`,
        nextStep: "Wear and sync the device for more days, then try again.",
      };
    case "advice_not_found":
      return {
        message:
          "This advice is not available. It may be hidden or deleted, or its source may be turned off.",
        nextStep: "Search the advice again for current items.",
      };
    case "advice_changed":
      return {
        message: "The advice was changed or deleted after the proposal.",
        nextStep: "Reject this proposal and create a new one.",
      };
    case "quote_not_found":
      return {
        message:
          "A quote is missing or does not exactly match one text of this advice.",
        nextStep:
          "Copy the exact words from the full advice. An age range needs its own quote.",
      };
    case "number_not_in_quote":
      return {
        message: "The target is not a number in its quote.",
        nextStep: "Use the daily steps the quote states.",
      };
    case "target_out_of_range":
      return {
        message: "The target must be from 1,000 to 20,000 steps a day.",
        nextStep: "Choose advice with a target in that range.",
      };
    case "age_not_applicable":
      return {
        message: "The advice is for a different age group.",
        nextStep: "Choose advice that fits the user's age.",
      };
    case "goal_not_found":
      return {
        message: "No goal has this ID.",
        nextStep: "List the goals for current IDs.",
      };
    case "goal_not_approved":
      return {
        message: "This goal was never approved, so it has no progress.",
        nextStep: `The user can review an open proposal with: ${cliCommand("goals review")}`,
      };
    case "active_goal_exists":
      return {
        message: "Another goal is active. Only one can be active at a time.",
        nextStep: `Cancel it first with: ${cliCommand("goals cancel")}`,
      };
    case "invalid_transition":
      return {
        message: "The goal's status does not allow this. It may have expired.",
        nextStep: `Check it with: ${cliCommand("goals list")}`,
      };
    default:
      return explainHealthError(error);
  }
}
