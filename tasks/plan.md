# Implementation Plan: goal-engine

Source spec: [spec/SPEC-goal-engine.md](../spec/SPEC-goal-engine.md), with the walking and goal tools from [spec/SPEC-mcp-server.md](../spec/SPEC-mcp-server.md). Shared rules: [spec/capability-map.md](../spec/capability-map.md).

Checklist: [todo.md](todo.md). This is the last V1 module. The X importer was dropped from V1.

## Architecture Decisions

- **Rules are pure functions** in `rules.ts`, `quotes.ts` and `progress.ts`. `engine.ts` adds storage and the clock.
- **Quotes are in their own table**, linked to the advice item. When the item is deleted, SQLite deletes its quotes in the same step, so `advice-kb` needs no knowledge of goals.
- **A fingerprint of the item** is saved with each proposal, so any change blocks approval.
- **One active goal** is also enforced by a database index.
- **Expiry and completion** are applied whenever goals are read. Nothing runs in the background.
- **The migration only adds tables.**

## Tasks

Every task also requires typecheck, lint, tests and build to pass, and gets its own commit.

| Task | Acceptance | Depends on |
|---|---|---|
| **T27** Tables and profile | `profile set` saves the profile from an interactive terminal. Older databases upgrade without loss. | none |
| **T28** Goal rules | Baseline, quote, number, age, weekly target and progress rules pass every boundary in the spec. | none |
| **T29** Proposals and lifecycle | Proposals are checked, saved, expired, approved, rejected, cancelled and completed as specified. | T27, T28 |
| **T30** Goal commands | `goals list`, `review` and `cancel` work. `source remove` lists goals that quote the source. | T29 |
| **T31** Goal tools | The four tools match the spec and its consent and source-access rules. | T29 |
| **T32** Final checks and guide | Coverage limits hold, a full journey test passes, and the README and specs are current. | all |
