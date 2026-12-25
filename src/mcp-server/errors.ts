import { explainGoalError, type GoalError } from "../goal-engine/index.js";
import {
  explainHealthError,
  type HealthError,
} from "../health-connector/index.js";
import { cliCommand } from "../shared/project.js";
import type { ToolFailure } from "./tool.js";

export function consentRequired(): ToolFailure {
  return {
    code: "consent_required",
    message: "The user has not allowed AI clients to read their health data.",
    next_step: `Ask the user to run this in their own terminal if they want to allow it: ${cliCommand("consent ai grant")}`,
  };
}

export function healthFailure(error: HealthError): ToolFailure {
  const { message, nextStep } = explainHealthError(error);
  return { code: error, message, next_step: nextStep };
}

export function goalFailure(error: GoalError): ToolFailure {
  const { message, nextStep } = explainGoalError(error);
  return { code: error, message, next_step: nextStep };
}

export function noReadableSources(someEnabled: boolean): ToolFailure {
  return {
    code: "no_readable_sources",
    message: "There are no advice sources that AI clients can read.",
    next_step: someEnabled
      ? `Ask the user to run this in their own terminal if they want to share a source: ${cliCommand("source ai-access <name> on")}. To see the names: ${cliCommand("source list")}`
      : `Ask the user to add a file they trust in their own terminal: ${cliCommand("source add file <path>")}`,
  };
}

export function adviceNotFound(): ToolFailure {
  return {
    code: "advice_not_found",
    message: "No readable advice has this ID.",
    next_step: "Search again with search_health_advice for current IDs.",
  };
}

export function accessChanged(): ToolFailure {
  return {
    code: "access_changed",
    message: "The user changed which sources can be read during this request.",
    next_step: "Try again.",
  };
}
