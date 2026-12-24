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
