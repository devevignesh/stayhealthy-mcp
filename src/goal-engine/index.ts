export {
  type AdviceState,
  GOAL_STATUSES,
  GOAL_WARNINGS,
  type Goal,
  type GoalEngine,
  type GoalProgress,
  type GoalReview,
  type GoalStatus,
  type GoalWarning,
  openGoalEngine,
  type ProposalInput,
  type WalkingAssessment,
} from "./engine.js";
export { explainGoalError, type GoalError } from "./errors.js";
export {
  ageFrom,
  isBirthYear,
  loadProfile,
  type Profile,
  SAFETY_QUESTION,
  SEXES,
  saveProfile,
} from "./profile.js";
export { MIN_RECORDED_DAYS, PROGRESSION_NOTICE } from "./rules.js";
