import { createHash } from "node:crypto";
import { and, desc, eq, lt, lte } from "drizzle-orm";
import type { AdviceBase, Audience, FullAdvice } from "../advice-kb/index.js";
import type { AppDatabase } from "../db/connection.js";
import { goalAdvice, goals } from "../db/schema.js";
import { inTransaction } from "../db/transaction.js";
import type { HealthConnector } from "../health-connector/index.js";
import { addDays, type DateRange, localDate } from "../shared/dates.js";
import { err, ok, type Result } from "../shared/result.js";
import type { GoalError } from "./errors.js";
import { ageFrom, loadProfile } from "./profile.js";
import { calculateProgress, type Progress } from "./progress.js";
import { hasNumber, isQuoted } from "./quotes.js";
import {
  BASELINE_DAYS,
  type Baseline,
  calculateBaseline,
  checkProfile,
  explainTargets,
  GOAL_WEEKS,
  isAgeInRange,
  isTargetInRange,
  weeklyTargets,
} from "./rules.js";

const PROPOSAL_LIFETIME_MS = 7 * 24 * 60 * 60_000;

export const GOAL_STATUSES = goals.status.enumValues;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

export const GOAL_WARNINGS = [
  "age_not_addressed",
  "age_not_stated",
  "clinical_terms",
  "author_unconfirmed",
] as const;
export type GoalWarning = (typeof GOAL_WARNINGS)[number];

export interface ProposalInput {
  adviceId: string;
  targetSteps: number;
  targetQuote: string;
  ageMin?: number | undefined;
  ageMax?: number | undefined;
  ageQuote?: string | undefined;
}

export interface QuotedAdvice {
  adviceId: string;
  source: string;
  targetQuote: string;
  ageMin: number | null;
  ageMax: number | null;
  ageQuote: string | null;
}

/**
 * unavailable: hidden, or its source is disabled. private: AI clients may not
 * read its source. deleted: the text is gone, and the quotes with it.
 */
export type AdviceState =
  "unchanged" | "changed" | "unavailable" | "private" | "deleted";

export interface Goal {
  goalId: string;
  status: GoalStatus;
  adviceTarget: number;
  baselineSteps: number;
  baselineDays: number;
  weeklyTargets: number[];
  explanation: string;
  warnings: GoalWarning[];
  proposedAt: string;
  startDate: string | null;
  endDate: string | null;
  cancelledOn: string | null;
  adviceState: AdviceState;
  /** Null if it was deleted or the reader may not see it. */
  advice: QuotedAdvice | null;
}

export interface WalkingAssessment {
  /** Can be one year low. Null without a profile. */
  age: number | null;
  baseline: Baseline;
  range: DateRange;
  asOf: string;
  stale: boolean;
  /** Why no goal can be proposed. Empty if one can. */
  blockedBy: (
    | "profile_incomplete"
    | "needs_clinician_advice"
    | "insufficient_data"
  )[];
}

export interface GoalProgress extends Progress {
  goal: Goal;
  /** Null before the goal starts. */
  asOf: string | null;
  stale: boolean;
}

export interface GoalReview {
  goal: Goal;
  /** Null if the item is not available. */
  item: FullAdvice | null;
  /** Every warning, with the words in the text that caused it. */
  warnings: { code: GoalWarning; words: string[] }[];
}

export type GoalEngine = ReturnType<typeof openGoalEngine>;

type StoredGoal = typeof goals.$inferSelect;
type StoredAdvice = typeof goalAdvice.$inferSelect;
interface Stored {
  goal: StoredGoal;
  quoted: StoredAdvice | null;
}

export function openGoalEngine(deps: {
  db: AppDatabase;
  connector: Pick<HealthConnector, "getDailySteps">;
  advice: Pick<AdviceBase, "get">;
  now(): Date;
}) {
  const { db, connector, advice } = deps;

  /** Applies the changes that only time makes. Every operation starts here. */
  function refresh(now: Date): void {
    const oldest = new Date(now.getTime() - PROPOSAL_LIFETIME_MS);
    db.update(goals)
      .set({ status: "expired" })
      .where(
        and(
          eq(goals.status, "proposed"),
          lte(goals.proposedAt, oldest.toISOString()),
        ),
      )
      .run();
    db.update(goals)
      .set({ status: "completed" })
      .where(and(eq(goals.status, "active"), lt(goals.endDate, localDate(now))))
      .run();
  }

  const select = () =>
    db
      .select({ goal: goals, quoted: goalAdvice })
      .from(goals)
      .leftJoin(goalAdvice, eq(goalAdvice.goalId, goals.id));

  function find(goalId: string): Stored | null {
    if (!/^[1-9]\d{0,14}$/.test(goalId)) return null;
    return (
      select()
        .where(eq(goals.id, Number(goalId)))
        .get() ?? null
    );
  }

  function stateOf(
    quoted: StoredAdvice | null,
    audience: Audience,
  ): AdviceState {
    if (!quoted) return "deleted";
    const id = String(quoted.adviceId);
    const item = advice.get(id, "cli");
    if (!item) return "unavailable";
    if (audience === "ai" && !advice.get(id, "ai")) return "private";
    return fingerprint(item) === quoted.fingerprint ? "unchanged" : "changed";
  }

  function view({ goal, quoted }: Stored, audience: Audience): Goal {
    const { id, weeklyTargets, warnings, ...rest } = goal;
    const adviceState = stateOf(quoted, audience);
    const isShown =
      audience === "cli" ||
      adviceState === "unchanged" ||
      adviceState === "changed";
    return {
      goalId: String(id),
      ...rest,
      weeklyTargets,
      explanation: explainTargets(goal),
      warnings: GOAL_WARNINGS.filter((code) => warnings.includes(code)),
      adviceState,
      advice:
        quoted && isShown
          ? {
              adviceId: String(quoted.adviceId),
              source: quoted.source,
              targetQuote: quoted.targetQuote,
              ageMin: quoted.ageMin,
              ageMax: quoted.ageMax,
              ageQuote: quoted.ageQuote,
            }
          : null,
    };
  }

  async function readBaseline(now: Date) {
    const today = localDate(now);
    const range = {
      from: addDays(today, -BASELINE_DAYS),
      to: addDays(today, -1),
    };
    const steps = await connector.getDailySteps(range);
    if (!steps.ok) return steps;
    const { days, asOf, stale } = steps.value;
    return ok({ baseline: calculateBaseline(days), range, asOf, stale });
  }

  /** Everything that must hold before the baseline is needed. */
  function checkInput(
    input: ProposalInput,
    now: Date,
  ): Result<FullAdvice, GoalError> {
    const profile = loadProfile(db);
    const blocked = checkProfile(profile);
    if (blocked || !profile) return err(blocked ?? "profile_incomplete");
    if (!isTargetInRange(input.targetSteps)) return err("target_out_of_range");
    const item = advice.get(input.adviceId, "ai");
    if (!item) return err("advice_not_found");
    const { targetQuote, ageQuote } = input;
    const min = input.ageMin ?? null;
    const max = input.ageMax ?? null;
    const hasRange = min !== null || max !== null;
    if (
      !isQuoted(item.documents, targetQuote) ||
      (hasRange && ageQuote === undefined) ||
      (ageQuote !== undefined && !isQuoted(item.documents, ageQuote))
    ) {
      return err("quote_not_found");
    }
    if (!hasNumber(targetQuote, input.targetSteps)) {
      return err("number_not_in_quote");
    }
    return isAgeInRange(ageFrom(profile.birthYear, now), min, max)
      ? ok(item)
      : err("age_not_applicable");
  }

  /** The proposal already made today from the same input and text. */
  function findRepeat(
    input: ProposalInput,
    item: FullAdvice,
    now: Date,
  ): Stored | undefined {
    return select()
      .where(
        and(
          eq(goals.status, "proposed"),
          eq(goals.adviceTarget, input.targetSteps),
          eq(goalAdvice.adviceId, Number(item.adviceId)),
          eq(goalAdvice.targetQuote, input.targetQuote),
          eq(goalAdvice.fingerprint, fingerprint(item)),
        ),
      )
      .all()
      .find(
        ({ goal, quoted }) =>
          localDate(new Date(goal.proposedAt)) === localDate(now) &&
          quoted?.ageMin === (input.ageMin ?? null) &&
          quoted.ageMax === (input.ageMax ?? null) &&
          quoted.ageQuote === (input.ageQuote ?? null),
      );
  }

  function saveProposal(
    input: ProposalInput,
    item: FullAdvice,
    baseline: { steps: number; recordedDays: number },
    now: Date,
  ): Stored {
    const ages = {
      ageMin: input.ageMin ?? null,
      ageMax: input.ageMax ?? null,
    };
    const goal = db
      .insert(goals)
      .values({
        status: "proposed",
        adviceTarget: input.targetSteps,
        baselineSteps: baseline.steps,
        baselineDays: baseline.recordedDays,
        weeklyTargets: weeklyTargets(baseline.steps, input.targetSteps),
        warnings: findWarnings(item, ages).map(({ code }) => code),
        proposedAt: now.toISOString(),
      })
      .returning()
      .get();
    const quoted = db
      .insert(goalAdvice)
      .values({
        goalId: goal.id,
        adviceId: Number(item.adviceId),
        source: item.source,
        targetQuote: input.targetQuote,
        ...ages,
        ageQuote: input.ageQuote ?? null,
        fingerprint: fingerprint(item),
      })
      .returning()
      .get();
    return { goal, quoted };
  }

  /** Moves a goal on, or explains why its status does not allow it. */
  function change(
    goalId: string,
    from: GoalStatus,
    update: (
      stored: Stored,
      now: Date,
    ) => Result<Partial<StoredGoal>, GoalError>,
  ): Result<Goal, GoalError> {
    return inTransaction<Goal, GoalError>(db, () => {
      const now = deps.now();
      refresh(now);
      const stored = find(goalId);
      if (!stored) return err("goal_not_found");
      if (stored.goal.status !== from) return err("invalid_transition");
      const values = update(stored, now);
      if (!values.ok) return values;
      const goal = db
        .update(goals)
        .set(values.value)
        .where(eq(goals.id, stored.goal.id))
        .returning()
        .get();
      return ok(view({ goal, quoted: stored.quoted }, "cli"));
    });
  }

  /** Repeats the proposal's checks. Its numbers cannot have changed. */
  function checkApproval({ quoted }: Stored, now: Date): GoalError | null {
    const profile = loadProfile(db);
    const blocked = checkProfile(profile);
    if (blocked || !profile) return blocked ?? "profile_incomplete";
    const state = stateOf(quoted, "cli");
    if (state === "unavailable") return "advice_not_found";
    if (!quoted || state !== "unchanged") return "advice_changed";
    const age = ageFrom(profile.birthYear, now);
    if (!isAgeInRange(age, quoted.ageMin, quoted.ageMax)) {
      return "age_not_applicable";
    }
    const active = db
      .select({ id: goals.id })
      .from(goals)
      .where(eq(goals.status, "active"))
      .get();
    return active ? "active_goal_exists" : null;
  }

  return {
    /** True once the safety question is answered, whatever the answer. */
    isProfileComplete: () =>
      checkProfile(loadProfile(db)) !== "profile_incomplete",

    async assessWalking(): Promise<Result<WalkingAssessment, GoalError>> {
      const now = deps.now();
      const read = await readBaseline(now);
      if (!read.ok) return read;
      const profile = loadProfile(db);
      const blocked = checkProfile(profile);
      const { baseline } = read.value;
      return ok({
        ...read.value,
        age: profile && ageFrom(profile.birthYear, now),
        blockedBy: [
          ...(blocked ? [blocked] : []),
          ...(baseline.status === "ok" ? [] : [baseline.status]),
        ],
      });
    },

    /** Only for AI clients, so the advice must be open to them. */
    async proposeWalkingGoal(
      input: ProposalInput,
    ): Promise<Result<Goal, GoalError>> {
      const before = deps.now();
      refresh(before);
      const checked = checkInput(input, before);
      if (!checked.ok) return checked;
      const repeat = findRepeat(input, checked.value, before);
      if (repeat) return ok(view(repeat, "ai"));

      const read = await readBaseline(before);
      if (!read.ok) return read;
      const { baseline } = read.value;
      if (baseline.status !== "ok") return err(baseline.status);

      // The advice or profile may have changed while Google was answering.
      return inTransaction<Goal, GoalError>(db, () => {
        const now = deps.now();
        const current = checkInput(input, now);
        if (!current.ok) return current;
        const saved =
          findRepeat(input, current.value, now) ??
          saveProposal(input, current.value, baseline, now);
        return ok(view(saved, "ai"));
      });
    },

    /** Newest first. */
    listGoals(filter: { status?: GoalStatus }, audience: Audience): Goal[] {
      refresh(deps.now());
      return select()
        .where(filter.status && eq(goals.status, filter.status))
        .orderBy(desc(goals.id))
        .all()
        .map((stored) => view(stored, audience));
    },

    async getGoalProgress(
      goalId: string,
      audience: Audience,
    ): Promise<Result<GoalProgress, GoalError>> {
      const now = deps.now();
      refresh(now);
      const stored = find(goalId);
      if (!stored) return err("goal_not_found");
      const { startDate, endDate, cancelledOn, weeklyTargets } = stored.goal;
      if (!startDate || !endDate) return err("goal_not_approved");
      const asAt = cancelledOn ?? localDate(now);
      const plan = { startDate, weeklyTargets };
      if (asAt < startDate) {
        const goal = view(stored, audience);
        const progress = calculateProgress(plan, [], asAt);
        return ok({ goal, ...progress, asOf: null, stale: false });
      }
      const steps = await connector.getDailySteps({
        from: startDate,
        // biome-ignore lint/complexity/useMathMinMax: these are date strings
        to: asAt < endDate ? asAt : endDate,
      });
      if (!steps.ok) return steps;
      // Read again, because the goal or its advice may have changed meanwhile.
      const current = find(goalId);
      if (!current) return err("goal_not_found");
      const { days, asOf, stale } = steps.value;
      return ok({
        goal: view(current, audience),
        ...calculateProgress(plan, days, asAt),
        asOf,
        stale,
      });
    },

    /** Goals whose quotes are deleted together with the source. */
    goalsQuoting(source: string): Goal[] {
      refresh(deps.now());
      return select()
        .where(eq(goalAdvice.source, source))
        .orderBy(desc(goals.id))
        .all()
        .map((stored) => view(stored, "cli"));
    },

    reviewGoal(goalId: string): Result<GoalReview, GoalError> {
      refresh(deps.now());
      const stored = find(goalId);
      if (!stored) return err("goal_not_found");
      const goal = view(stored, "cli");
      const item = goal.advice && advice.get(goal.advice.adviceId, "cli");
      const found = item && goal.advice ? findWarnings(item, goal.advice) : [];
      return ok({
        goal,
        item,
        warnings: GOAL_WARNINGS.flatMap((code) => {
          const current = found.find((warning) => warning.code === code);
          if (current) return [current];
          return goal.warnings.includes(code) ? [{ code, words: [] }] : [];
        }),
      });
    },

    approveGoal: (goalId: string) =>
      change(goalId, "proposed", (stored, now) => {
        const refused = checkApproval(stored, now);
        if (refused) return err(refused);
        const startDate = addDays(localDate(now), 1);
        const endDate = addDays(startDate, GOAL_WEEKS * 7 - 1);
        return ok({ status: "active", startDate, endDate });
      }),

    rejectGoal: (goalId: string) =>
      change(goalId, "proposed", () => ok({ status: "rejected" })),

    cancelGoal: (goalId: string) =>
      change(goalId, "active", (_, now) =>
        ok({ status: "cancelled", cancelledOn: localDate(now) }),
      ),
  };
}

function fingerprint(item: FullAdvice): string {
  const { title, author, url, publishedAt, attribution, documents } = item;
  return createHash("sha256")
    .update(
      JSON.stringify([title, author, url, publishedAt, attribution, documents]),
    )
    .digest("hex");
}

function findWarnings(
  item: FullAdvice,
  { ageMin, ageMax }: { ageMin: number | null; ageMax: number | null },
): GoalReview["warnings"] {
  const { ageMentions, clinicalTerms } = item;
  const warnings: GoalReview["warnings"] = [];
  if (ageMentions.length === 0) {
    warnings.push({ code: "age_not_stated", words: [] });
  } else if (ageMin === null && ageMax === null) {
    warnings.push({ code: "age_not_addressed", words: ageMentions });
  }
  if (clinicalTerms.length > 0) {
    warnings.push({ code: "clinical_terms", words: clinicalTerms });
  }
  if (item.attribution === "user_supplied") {
    warnings.push({ code: "author_unconfirmed", words: [] });
  }
  return warnings;
}
