# Spec Delta: Optional health tracker

Status: implemented

## Objective

Let people use StayHealthy for advice alone. Today the shipped status tool treats a missing Google sign-in as unfinished setup.

## Current Behavior

`get_connection_status` ([SPEC-mcp-server.md](SPEC-mcp-server.md)) returns `google_connected`, `missing_permissions`, `ai_consent` and `next_step`. Without a Google sign-in, `next_step` always tells the user to sign in.

## New Behavior

- The tool also returns `advice` with `enabled_sources` and `readable_sources`, the number of those that AI clients can read. It returns no source names.
- `next_step` depends on what is set up:

| State | `next_step` |
|---|---|
| No tracker and no sources | Offers both: sign in to Google, or add a source |
| Sources only, at least one readable | None. Text output mentions that a tracker is optional. |
| Sources only, none readable | How to turn on AI access for a source |
| Tracker connected | As today. Missing sources are not treated as a problem. |

- The README describes the tracker, files and X as separate, optional setups.

## Success Criteria

- [x] With one readable source and no Google sign-in, `next_step` is empty and advice tools work.
- [x] Health tools still return `not_connected` or `consent_required` exactly as today.
- [x] Existing fields keep their names and meaning.
- [x] Existing Google sign-ins, consent and synced data are unaffected by the upgrade.

## Boundaries

No changes from the capability map. This ships with `advice-kb`.
