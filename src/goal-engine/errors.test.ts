import { expect, it } from "vitest";
import { explainGoalError, type GoalError } from "./errors.js";

// Typed as a record, so a new error must be added here.
const errors: Record<GoalError, true> = {
  not_connected: true,
  account_not_linked: true,
  reauth_required: true,
  scope_missing: true,
  rate_limited: true,
  unavailable: true,
  invalid_response: true,
  profile_incomplete: true,
  needs_clinician_advice: true,
  insufficient_data: true,
  advice_not_found: true,
  advice_changed: true,
  quote_not_found: true,
  number_not_in_quote: true,
  target_out_of_range: true,
  age_not_applicable: true,
  goal_not_found: true,
  goal_not_approved: true,
  active_goal_exists: true,
  invalid_transition: true,
};

it.each(Object.keys(errors) as GoalError[])("explains %s", (error) => {
  const { message, nextStep } = explainGoalError(error);
  expect(message).toMatch(/\.$/);
  expect(nextStep.length).toBeGreaterThan(10);
});
