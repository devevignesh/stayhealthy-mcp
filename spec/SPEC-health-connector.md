# Spec: health-connector — V1

Shared stack, commands, structure, style, testing and boundaries are in [capability-map.md](capability-map.md).

## Objective

Let the user connect a Google Health account, then give other modules reliable daily steps, active minutes and sleep, plus device sync status.

## Requirements

### Sign-in

- `cli auth google` opens the browser and completes OAuth with PKCE and a loopback redirect, using a "Desktop app" client.
- `npm run setup` guides a first-time user. It opens Google's personal-mode page, reads the client file that arrives in Downloads (only files named `client_secret*.json`), opens the page to enable the API, then runs sign-in, a 30-day sync, AI consent and `cli mcp install`. Consent texts and typed `yes` answers are the same as in the separate commands. Finished Google and consent steps are skipped on a repeat run.
- It requests only these scopes, each prefixed `https://www.googleapis.com/auth/googlehealth.`:
  - `activity_and_fitness.readonly`: steps and active minutes
  - `sleep.readonly`: sleep
  - `settings.readonly`: paired devices
- If the user declines a scope, the matching feature returns `scope_missing`. Other features still work.
- Tokens are stored in the macOS Keychain. The client ID and secret come from the downloaded client file, environment variables or the Keychain.
- An expired or revoked refresh token returns `reauth_required`.

### Consent

- Before sign-in, the CLI states what is read, why, and where it is stored. The user must type `yes`.
- `cli consent ai grant` is a separate step. It states that summaries will be sent to whichever AI client is connected. It is off by default.
- `cli consent ai revoke` takes effect on the next tool call, without a restart.
- Each grant and revocation is recorded with its time and text version.

### Google Health API

Base URL: `https://health.googleapis.com`

| Need | Request | Notes |
|---|---|---|
| Account check | `GET /v4/users/me/identity` | `ACCOUNT_NOT_LINKED` gets its own error |
| Devices | `GET /v4/users/me/pairedDevices` | Provides `lastSyncTime` and `deviceVersion` |
| Steps | `POST /v4/users/me/dataTypes/steps/dataPoints:dailyRollUp` | At most 90 days per request |
| Active minutes | `POST /v4/users/me/dataTypes/active-minutes/dataPoints:dailyRollUp` | At most 14 days per request |
| Sleep | `GET /v4/users/me/dataTypes/sleep/dataPoints:reconcile` | Filter on `sleep.interval.civil_end_time`; page size 25 |

- Steps and active minutes use `dataSourceFamily: "users/me/dataSourceFamilies/google-wearables"`. This excludes phone estimates and manual entries. It covers all Google and Fitbit wearables, not only the Air.
- Date ranges have an exclusive end. All pages are followed.
- `429`, `503` and `504` are retried up to 4 times with exponential backoff and jitter.

### Daily data

Each day of steps or active minutes has one status:

| Status | Meaning |
|---|---|
| `recorded` | Google returned a value, including zero |
| `not_worn` | The day ended before the last device sync and Google returned no value |
| `not_synced` | The day ended after the last device sync, or no sync time is available |
| `in_progress` | The day is today |

- Google documents an unset rollup as no on-wrist data and an explicit zero as worn with no activity. The two must stay distinct.
- Partial wear cannot be detected from this response. Summaries say so.
- With several paired wearables, the latest sync time across them is used.
- Sleep is assigned to the local date on which it ended. A date without a session is `no_record`.

### Sync

- `cli sync [--days 30]` fetches and upserts daily data. Repeating it creates no duplicates.
- Reads trigger a sync when stored data is over 15 minutes old.
- Each sync re-fetches at least the last 7 days, because devices can upload late.
- If Google is unavailable, stored data is returned with its `as_of` time and `stale: true`.

### Disconnect

- `cli disconnect google` removes the sign-in from the Keychain and deletes synced health data. Google's permission stays, and the user gets the link to remove it.
- `cli disconnect google --revoke` also revokes the permission at Google. It first warns that other apps using the same Google Cloud project may be signed out, and asks for `yes`. If revocation fails, local deletion still completes and the user gets the link.
- `cli data delete-all` also removes the profile, goals, stored posts, the X token, and `~/.stayhealthy/`. It asks for typed confirmation.

## Public Interface

```ts
getConnectionStatus(): Promise<ConnectionStatus>
getDeviceStatus(): Promise<Result<DeviceStatus[], HealthError>>
getDailySteps(range: DateRange): Promise<Result<DailySeries<DailySteps>, HealthError>>
getDailyActiveMinutes(range: DateRange): Promise<Result<DailySeries<DailyActiveMinutes>, HealthError>>
getSleep(range: DateRange): Promise<Result<DailySeries<DailySleep>, HealthError>>
hasAiConsent(): boolean

type HealthError =
  | "not_connected" | "account_not_linked" | "reauth_required"
  | "scope_missing" | "rate_limited" | "unavailable" | "invalid_response"
```

`DailySeries<T>` holds `days`, `asOf` and `stale`.

## Testing

- **Fixtures:** multiple pages, unset and zero rollups, a declined scope, an expired token, `429` then success, malformed responses, and sleep across midnight and daylight-saving changes.
- **Live test:** run once with the real Fitbit Air before starting `goal-engine`.

## Success Criteria

- [x] Sign-in works with a personal Google account and lists the Fitbit Air.
- [ ] Yesterday's steps equal the Google Health app's value for the same wearable source.
- [ ] After a short walk and a sync, today's step count increases.
- [x] A 30-day request returns exactly 30 dated entries, each with a status.
- [ ] A day with the device off is `not_worn` once a later sync completes.
- [ ] A 30-day active-minutes request is split into ranges of 14 days or less.
- [ ] No token appears in the database, logs or error messages.
- [ ] After `disconnect google`, no health data or token remains locally.

## Open Questions

- Resolved 2026-12-27: Google's personal mode ([docs](https://support.google.com/cloud/answer/15544987)) accepts the three Google Health scopes with a Desktop app client, and shows no unverified-app warning. Google documents no 7-day expiry for it. Confirm that the sign-in still works after 7 days.
- Resolved: other apps can share the same Google Cloud project, and revoking may sign them out. `disconnect google` is therefore local only unless `--revoke` is given.
- Resolved 2026-12-27: a "Desktop app" client works with the Health scopes.
