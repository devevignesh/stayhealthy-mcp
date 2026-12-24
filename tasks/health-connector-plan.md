# Implementation Plan: health-connector

Source spec: [spec/SPEC-health-connector.md](../spec/SPEC-health-connector.md), with the shell and health tools from [spec/SPEC-mcp-server.md](../spec/SPEC-mcp-server.md). Shared rules: [spec/capability-map.md](../spec/capability-map.md).

Checklist: [health-connector-todo.md](health-connector-todo.md)

## Overview

Build the first working slice of StayHealthy: sign in to Google Health, sync the Fitbit Air's steps, active minutes and sleep to a local database, and let Claude Desktop read summaries after consent.

`advice-kb`, `goal-engine` and their MCP tools are planned separately, after this module is proven on the real device.

## Dependency Graph

```text
T1 project setup
 └─ T2 Google sign-in ── Checkpoint A (real account)
     └─ T3 database and consent
         ├─ T4 MCP shell ─────────────┐
         └─ T5 API client, devices ───┴─ T6 device tool ── Checkpoint B
             └─ T7 step sync ─ T8 cached reads
                 ├─ T9 active minutes ─ T10 activity tool ── Checkpoint C
                 └─ T11 sleep sync ─ T12 sleep tool
                     └─ T13 disconnect ─ T14 delete all ─ T15 final checks ── Checkpoint D
```

T4 and T5 can run in parallel after T3. T9–T10 and T11–T12 can run in parallel after T8, but their database migrations must be merged one at a time.

## Architecture Decisions

- **Prove sign-in first.** Desktop OAuth with Health scopes is the biggest unknown, so T2 tests it before anything depends on it.
- **CLI before MCP for each data type.** Real data is checked in the terminal before an AI client sees it.
- **One consent gate.** A shared wrapper checks consent before a personal-data tool runs. No tool does its own check.
- **Injected dependencies.** `fetch`, clock, Keychain and browser opener are passed in, so `npm test` stays offline.
- **Local day boundaries use the Mac's time zone.** Travel across time zones can shift a day's status; this is documented, not solved, in V1.
- **A missing day and an unset rollup are treated alike.** Both mean Google returned no value. Only an explicit zero is recorded as zero.

## Tasks

Every task also requires `npm run typecheck`, `npm run lint` and `npm test` to pass.

### Phase 1: Prove access

#### T1: Project setup

A runnable, tested TypeScript package.

- **Acceptance**
  - `npm run cli -- --help` prints usage, and an unknown command exits with a non-zero code.
  - Every offline script for this stage in the capability map runs. `mcp`, `test:live` and `db:generate` arrive with T4, T15 and T3.
  - `.gitignore` covers build output, `.env*` and local databases.
- **Verify:** `npm ci && npm run build && npm run typecheck && npm run lint && npm test`
- **Depends on:** none
- **Files:** `package.json`, TypeScript, Biome and Vitest configs, `.gitignore`, `src/cli/index.ts` and its test, `src/shared/result.ts`
- **Size:** M (mostly small config files)

#### T2: Sign in to Google Health

`cli auth google` shows the disclosure, completes sign-in, stores tokens and confirms the linked account.

- **Acceptance**
  - The browser opens only after the user types `yes`. PKCE and `state` are used, and the callback listens on `127.0.0.1` only and closes after success, error or timeout.
  - Tokens are saved only in the Keychain. The granted scopes are recorded, including when some are declined.
  - Success is confirmed with `GET /v4/users/me/identity`. Unlinked accounts and denied sign-ins get distinct messages.
- **Verify:** `npm test -- src/health-connector/auth`, then sign in with the real account
- **Depends on:** T1, and your Google Cloud setup below
- **Files:** `src/health-connector/auth/oauth.ts`, `auth/oauth.test.ts`, `auth/token-store.ts`, `src/cli/auth.ts`
- **Size:** M

#### Checkpoint A: real account

- [x] Sign-in works with your Google account and a Desktop client. If Google rejects it, switch to the Web client fallback and update the spec before T3.
- [x] Token refresh works without another sign-in. (`auth google` refreshes once before it reports success.)
- [ ] Check whether the app can move to "In production" unverified, and record the answer in the capability map. (Moved to Checkpoint D: you will do this after the build.)

### Phase 2: Device status in Claude

#### T3: Database and consent

- **Acceptance**
  - The database is created with mode `0600` in a `0700` directory, uses WAL and a busy timeout, and migrates on open.
  - `cli consent ai grant`, `revoke` and `status` work. Consent is off by default, and granting requires typing `yes`.
  - Every AI consent change, and the Google disclosure accepted in T2's flow, is recorded with time and text version.
- **Verify:** `npm test -- src/db src/health-connector/consent`
- **Depends on:** T2
- **Files:** `src/db/connection.ts`, `src/db/schema.ts`, `src/health-connector/consent.ts`, its test, `src/cli/consent.ts` (plus the generated migration)
- **Size:** M

#### T4: MCP shell with `get_connection_status`

- **Acceptance**
  - The built server starts over stdio without credentials and returns the correct next setup command for each state.
  - Stdout carries only protocol messages. Logs on stderr hold tool name, duration and result code only.
  - `cli mcp config` prints valid JSON with absolute paths and edits nothing.
- **Verify:** `npm run build && npm test -- tests/integration/mcp-stdio.test.ts`
- **Depends on:** T3
- **Files:** `src/mcp-server/index.ts`, `src/mcp-server/server.ts`, `src/mcp-server/tools/connection-status.ts`, `src/cli/mcp.ts`, `tests/integration/mcp-stdio.test.ts`
- **Size:** M

#### T5: Google Health client and `cli devices`

- **Acceptance**
  - `cli devices` lists paired devices and last sync times, following all pages.
  - `429`, `503` and `504` are retried up to 4 times with backoff and jitter. Other failures map to the spec's `HealthError` codes.
  - Responses are validated, and errors never include tokens or response bodies.
- **Verify:** `npm test -- src/health-connector/api`, then compare `npm run cli -- devices` with the Google Health app
- **Depends on:** T3
- **Files:** `src/health-connector/api/client.ts`, `api/client.test.ts`, `api/devices.ts`, `api/devices.test.ts`, `src/cli/devices.ts`
- **Size:** M

#### T6: Consent gate and `get_device_status`

- **Acceptance**
  - With consent off, the tool returns `consent_required`, reads no health data and makes no Google request.
  - With consent on, it returns devices and last sync times. Revoking consent blocks the next call without a restart.
  - Expected errors include `code`, a plain message and `next_step`. Unexpected errors return `internal_error` without a stack trace.
- **Verify:** `npm test -- src/mcp-server`
- **Depends on:** T4, T5
- **Files:** `src/mcp-server/personal-data-tool.ts`, its test, `src/mcp-server/errors.ts`, `src/mcp-server/tools/device-status.ts`, `src/mcp-server/server.ts`
- **Size:** M

#### Checkpoint B: Claude sees the device

- [x] Claude Desktop connects using the printed config and lists both tools.
- [x] Claude is refused before consent, and names your Fitbit Air after it.
- [x] You review before daily health data is added.

### Phase 3: Activity

#### T7: Sync daily steps

- **Acceptance**
  - `cli sync --days 30` stores steps from `google-wearables` and prints 30 dated entries, each with a status. Running it again creates no duplicates.
  - Unset and missing values become `not_worn` or `not_synced`, based on the last device sync. An explicit zero stays `recorded`.
  - Tests cover midnight, daylight-saving changes, multiple devices and an unknown sync time.
  - The phone's own `MobileTrack` entry is ignored when finding the last wearable sync. Google also reports it as type `TRACKER` (seen on the real account), so type alone is not enough.
- **Verify:** `npm test -- src/health-connector/daily`, then compare yesterday's total with the Google Health app
- **Depends on:** T5
- **Files:** `src/health-connector/api/steps.ts`, `daily/day-status.ts`, `daily/day-status.test.ts`, `daily/sync.ts`, `src/cli/sync.ts` (plus schema and migration)
- **Size:** M

#### T8: Cached reads

- **Acceptance**
  - `getDailySteps` returns one entry per requested day, and syncs first only when data is over 15 minutes old or days are missing.
  - A sync always re-fetches at least the last 7 days.
  - If Google is unavailable, stored data is returned with `as_of` and `stale: true`. With nothing stored, the error is returned.
- **Verify:** `npm test -- src/health-connector/daily/read.test.ts`
- **Depends on:** T7
- **Files:** `src/health-connector/daily/read.ts`, `daily/read.test.ts`, `daily/sync.ts`, `src/health-connector/index.ts`
- **Size:** M

#### T9: Add active minutes

- **Acceptance**
  - `cli sync` also stores active minutes, using the same statuses and cached reads as steps.
  - A 30-day request is split into ranges of 14 days or less, with no gaps or overlaps.
  - A failure in one data type does not discard the other.
- **Verify:** `npm test -- src/health-connector`, then compare one day with the Google Health app
- **Depends on:** T8
- **Files:** `src/health-connector/api/active-minutes.ts`, its test, `daily/sync.ts`, `daily/read.ts` (plus schema and migration)
- **Size:** M

#### T10: `get_activity_summary`

- **Acceptance**
  - Returns daily steps and active minutes for 1–90 days, with status, date range, `as_of` and `stale`.
  - Averages use only `recorded` days and state how many days were used. The partial-wear limitation is included.
  - Cached responses take under 500 ms.
- **Verify:** `npm test -- src/mcp-server/tools/activity-summary.test.ts`
- **Depends on:** T6, T9
- **Files:** `src/mcp-server/tools/activity-summary.ts`, its test, `src/mcp-server/server.ts`
- **Size:** S

#### Checkpoint C: real activity data

- [x] Yesterday's steps match the Google Health app for the same wearable source.
- [x] A short walk followed by a device sync increases today's count.
- [x] Claude correctly summarizes your last 30 days and does not call missing days inactive.

### Phase 4: Sleep and cleanup

#### T11: Sync sleep

- **Acceptance**
  - Sessions are assigned to the local date they ended. Dates without one are `no_record`.
  - Requests filter on end time and follow all pages of 25.
  - Naps, sleep across midnight and daylight-saving changes are tested. Several sessions on one date are stored separately and totaled.
- **Verify:** `npm test -- src/health-connector/api/sleep.test.ts`, then compare last night with the Google Health app
- **Depends on:** T8
- **Files:** `src/health-connector/api/sleep.ts`, its test, `daily/sync.ts`, `daily/read.ts` (plus schema and migration)
- **Size:** M

#### T12: `get_sleep_summary`

- **Acceptance**
  - Returns nightly duration, average, missing nights, `as_of` and `stale` for 1–90 days.
  - Missing nights never count as zero sleep.
  - A declined sleep scope returns `scope_missing`, while activity tools still work.
- **Verify:** `npm test -- src/mcp-server/tools/sleep-summary.test.ts`
- **Depends on:** T6, T11
- **Files:** `src/mcp-server/tools/sleep-summary.ts`, its test, `src/mcp-server/server.ts`
- **Size:** S

#### T13: Disconnect Google

- **Acceptance**
  - `cli disconnect google` removes the sign-in and all synced health data. It does not contact Google.
  - With `--revoke` it also revokes the permission, after a warning and a typed `yes`. If revocation fails, local deletion still completes and the manual revocation link is shown.
  - Running it while disconnected succeeds with a clear message.
- **Verify:** `npm test -- src/health-connector/disconnect.test.ts`
- **Depends on:** T10, T12
- **Files:** `src/health-connector/disconnect.ts`, its test, `src/cli/disconnect.ts`
- **Size:** S

#### T14: Delete all local data

- **Acceptance**
  - `cli data delete-all` requires typed confirmation, then removes StayHealthy's Keychain entries and data directory.
  - It lists what will be deleted first. It refuses a directory StayHealthy did not create, so a wrong `STAYHEALTHY_HOME` cannot erase other files.
  - Later modules can register their own Keychain entries for removal.
- **Verify:** `npm test -- src/cli/data.test.ts` (temporary directories only)
- **Depends on:** T13
- **Files:** `src/cli/data.ts`, its test, `src/shared/secrets.ts`, `src/db/connection.ts`
- **Size:** M

#### T15: Final checks and setup guide

- **Acceptance**
  - A contract test snapshots all 4 tools, their schemas and annotations.
  - A test runs every command and tool with marker tokens and health values, and finds none in logs or errors.
  - `npm run test:live` covers device, steps and sleep reads without printing values. The README covers setup, consent, weekly sign-in and deletion.
- **Verify:** `npm run test:coverage && npm run build && npm run test:live`
- **Depends on:** T14
- **Files:** `tests/integration/contract.test.ts`, `tests/integration/privacy.test.ts`, `tests/live/google-health.test.ts`, `vitest.live.config.ts`, `README.md`
- **Size:** M

#### Checkpoint D: module complete

- [ ] Every success criterion in the health-connector spec is checked, including a day with the device off.
- [x] Line coverage is at least 80%. (96.9%)
- [ ] You try disconnect and sign-in once with the real account.
- [ ] Try moving the Google app to "In production", and record the answer in the capability map.
- [x] You approve before `advice-kb` is planned.

## What You Need to Do

Before T2 can be verified:

1. Create a Google Cloud project and enable the Google Health API.
2. Set the app to External and Testing, and add your Google account as a test user.
3. Add the three read scopes: `activity_and_fitness`, `sleep` and `settings`.
4. Create a **Desktop app** OAuth client and keep its ID and secret ready. Do not paste them into chat or commit them.

Before Checkpoint C, leave the Fitbit Air off for one full day, then sync. This provides the `not_worn` test.

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Desktop OAuth client does not work with Health scopes | High | Tested first, in T2. Fallback is a Web client with a `localhost` redirect. |
| Weekly sign-in while in Testing | Medium | `reauth_required` with a one-command fix. Alternative checked at Checkpoint A. |
| Google's responses differ from its docs | High | Validate at the boundary and compare with the app at each data step. Fixtures copy the real shape, with invented values. |
| Totals differ from the app because it includes phone data | Medium | Compare the same wearable source. |
| MCP SDK 2.x or TypeScript 7 has tooling gaps | Medium | T1 and T4 exercise them early. Any version change is raised with you. |

## Open Questions

None block T1. Checkpoint A answers the two Google questions in the specs.
