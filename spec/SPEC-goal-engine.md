# Spec: goal-engine — V1

Shared stack, commands, structure, style, testing and boundaries are in [capability-map.md](capability-map.md).

## Objective

Combine the user's step baseline with a step target quoted from one of the doctor's posts to propose a gradual 4-week walking goal, then track it after the user approves.

The progression rules below are product defaults, not medical guidance or the doctor's advice. Output must say so.

## Requirements

### Profile

- `cli profile set` stores birth year, optional sex, and the answer to: "Has a clinician told you to limit physical activity, or do you have symptoms that make walking unsafe?"
- Age is calculated conservatively from birth year as the current year minus birth year minus 1, so it can be one year low. The CLI says so.
- If the safety answer is yes or missing, no goal can be proposed. The result is `needs_clinician_advice` or `profile_incomplete`.

### Baseline

- Uses the last 28 complete days.
- Counts only `recorded` days and needs at least 14. Otherwise it returns `insufficient_data`.
- The baseline is the median daily steps, rounded down to the nearest 100.

### Proposal checks

The AI client reads a thread and submits:

| Input | Meaning |
|---|---|
| `thread_id` | The source thread |
| `target_steps` | The daily steps the post recommends; the lower number if it gives a range |
| `target_quote` | Exact text containing that number |
| `age_min`, `age_max`, `age_quote` | The post's age group and its exact text, if it states one |

Code refuses the proposal unless:

1. The thread is available and not hidden.
2. Each quote exactly matches text in the thread.
3. `target_steps` appears in `target_quote`, allowing forms such as `8,000`, `8000` and `8k`.
4. `target_steps` is from 1,000 to 20,000.
5. The user's age is within the submitted age range, if there is one. An age range requires an `age_quote`.

Code adds warnings, which are saved with the proposal and shown at approval:

- `age_not_addressed`: the thread has `age_mentions`, but no age range was submitted.
- `age_not_stated`: the thread has no detected age group.
- `clinical_terms`: the thread names a disease, symptom or medication.

These checks prove the number is in the post. They cannot prove that the post recommends it, so the user's approval is the final check.

### Weekly targets

- The advice target is `target_steps`.
- **Below target:** each week adds 500 steps to the previous week, starting from the baseline and stopping at the target.
- **At or above target:** all four weeks use the advice target as a maintenance goal. The proposal never tells the user to walk less.

Example with a baseline of 4,000 and a target of 8,000:

| Week | Daily target |
|---|---|
| 1 | 4,500 |
| 2 | 5,000 |
| 3 | 5,500 |
| 4 | 6,000 |

The proposal states that week 4 is a step toward the target, not the target itself.

A proposal stores the baseline, thread ID, quotes, target, warnings, weekly targets and explanation. It expires after 7 days.

### Goal lifecycle

`proposed` → `active` → `completed` or `cancelled`. A proposal can also become `rejected` or `expired`.

- `cli goals review` shows the calculation, the full original thread and every warning, then asks for approval. It requires an interactive terminal.
- The goal starts the day after approval and lasts 28 days.
- Only one goal can be active. A second proposal can be saved, but approving it requires cancelling the active goal first.
- Targets never change after approval. A change needs a new proposal.
- If the source post is edited, the goal continues with a warning. If it becomes unavailable, its stored quotes are also deleted.
- `cli goals cancel` ends an active goal.

### Progress

- A day is **met** if its recorded steps reach that week's target, and **missed** if recorded steps fall short. Other days are **unknown**.
- A week is met with at least 5 met days. It is missed once 5 is no longer possible, even if every unknown and remaining day were met. A finished week that is neither is `insufficient_data`. An unfinished one is `in_progress`.
- Progress reports met, missed and unknown days, average steps on recorded days, and the data's `as_of` time.
- After the last day, the goal becomes `completed` with its results, whether or not targets were met. Late data can still update results for 7 days.

## Public Interface

```ts
assessWalking(): Promise<Result<WalkingAssessment, GoalError>>
proposeWalkingGoal(input: ProposalInput): Promise<Result<GoalProposal, GoalError>>
listGoals(filter?: { status?: GoalStatus }): Goal[]
getGoalProgress(goalId: string): Promise<Result<GoalProgress, GoalError>>

// Used by the CLI only
approveGoal(goalId: string): Result<Goal, GoalError>
rejectGoal(goalId: string): Result<Goal, GoalError>
cancelGoal(goalId: string): Result<Goal, GoalError>
```

`WalkingAssessment` holds the user's age, baseline, data completeness, and whether a goal can be proposed, with reasons if not.

`GoalError` includes `HealthError` plus `profile_incomplete`, `needs_clinician_advice`, `insufficient_data`, `advice_not_found`, `quote_not_found`, `number_not_in_quote`, `target_out_of_range`, `age_not_applicable`, `goal_not_found`, `active_goal_exists` and `invalid_transition`.

## Testing

- Rules are pure functions with table-driven tests at each boundary: 13 and 14 valid days, minimum and maximum age, number formats in quotes, targets of 999, 1,000, 20,000 and 20,001, baseline just below and at the target, and 4 and 5 met days.
- Property tests with generated inputs confirm that weekly targets never fall, never rise by more than 500, and never exceed the advice target.
- A fixed clock covers week boundaries, expiry and daylight-saving changes.

## Success Criteria

- [ ] The 4,000 to 8,000 example produces exactly 4,500, 5,000, 5,500 and 6,000.
- [ ] Days with status `not_worn` or `not_synced` never lower a baseline or count as missed.
- [ ] A proposal with an altered quote, or a number missing from its quote, is refused.
- [ ] A user aged 35 is refused when the proposal gives the post's age range as 60 and over. If the range is omitted, the age warning appears at approval.
- [ ] A yes or missing safety answer blocks every proposal.
- [ ] A proposal has no progress and is not active until approved in the CLI.
- [ ] The same inputs always give the same proposal.
- [ ] Branch coverage is at least 95%.

## Open Questions

None. The defaults of 500 extra steps per week and 5 met days out of 7 were accepted for now.
