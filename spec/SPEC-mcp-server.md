# Spec: mcp-server — V1

Status: revision approved 2026-12-24. Built. The unticked criteria need Claude Desktop with your own data. [SPEC-delta-optional-tracker.md](SPEC-delta-optional-tracker.md) is included below.

Shared stack, commands, structure, style, testing and boundaries are in [capability-map.md](capability-map.md).

## Objective

Give Claude Desktop, and other local MCP clients, a small set of tools for reading health summaries, finding cited advice from sources the user chose, and proposing and tracking walking goals.

## Requirements

### Tools

| Tool | Input | Returns | Health consent |
|---|---|---|---|
| `get_connection_status` | none | Connected, consent and profile-complete flags, counts of enabled and readable advice sources, and the next setup command | No |
| `get_device_status` | none | Devices and last sync time | Yes |
| `get_activity_summary` | `days` (1–90, default 30) | Daily steps and active minutes with status, averages, completeness | Yes |
| `get_sleep_summary` | `days` (1–90, default 30) | Nightly duration, average, missing nights | Yes |
| `list_advice_sources` | none | Readable sources with type, author, item count and topics, plus a count of sources without AI access | No |
| `search_health_advice` | `text`, `topic`, `sources`, `limit` | Matching original items or marked excerpts, with origin and labels, and match counts per source | No |
| `get_advice` | `advice_id` | One full original item with origin and labels | No |
| `assess_walking` | none | Age, baseline, and whether a goal can be proposed | Yes |
| `create_goal_proposal` | `advice_id`, `target_steps`, `target_quote`, optional `age_min`, `age_max`, `age_quote` | Saved proposal, warnings, and the CLI command to review it | Yes |
| `list_goals` | `status` | Goals and proposals | Yes |
| `get_goal_progress` | `goal_id` | Daily and weekly progress | Yes |

- "No" for advice tools means health consent is not needed. They still return only sources with AI access on.
- `create_goal_proposal` is the only tool that saves user-visible state. The others are annotated read-only, though they may refresh the local cache.
- Repeating a proposal with the same input on the same day returns the existing proposal.
- There are no tools for approval, consent, sign-in, adding or changing sources, import or deletion. Such requests are answered with the CLI command to run.

### Responses

- Every tool has a Zod input schema and output schema, and returns structured content plus a short text version. Advice tools return the same JSON as text, so clients that read only text still see the origin and the untrusted mark.
- Health results include the date range, `as_of`, `stale` and completeness.
- Advice results hold `original_text`, `source`, `author`, `url`, `published_at`, `attribution`, `truncated` and labels. Missing values are `null`.
- Tool descriptions tell the AI to:
  - cite the source and its link, if there is one, and keep its own explanation separate from the source's words
  - present each source separately and point out disagreements, without averaging them or picking a winner silently
  - read the full item before relying on an excerpt
  - mention stated age groups and precautions
  - not describe a source as verified or endorsed by StayHealthy
- The `create_goal_proposal` description tells the AI to use only general advice, not disease-specific advice, and to submit any stated age group.
- Goal results mark the weekly progression as a StayHealthy default.
- Advice and goal results include: "General information, not medical advice."
- Imported text, titles and author names are returned in an object marked `untrusted_content: true`.
- Results contain daily summaries only. They never contain minute-level data, tokens, Google account IDs or birth year.

### Setup guidance

The tracker and advice sources are both optional. `next_step` in `get_connection_status` depends on what is set up:

| State | `next_step` |
|---|---|
| No tracker and no sources | Offers both: `cli setup`, or add a source |
| Sources only, at least one readable | None. The text mentions that a tracker is optional. |
| Sources only, none readable | How to turn on AI access for a source |
| Tracker connected | Consent or a missing permission, if needed. Missing sources are not a problem. |

### Errors

- Expected errors return `isError: true` with a `code`, plain message and `next_step`.
- With no readable source, advice tools return `no_readable_sources` and the command to add one or turn on AI access.
- If the user turns off a source during a read, the result is discarded and `access_changed` is returned.
- `consent_required` is checked before any health data is read, and the response contains no health values.
- Unexpected errors return `internal_error` with a log reference and no stack trace.

### Runtime

- The transport is stdio only, with no network listener.
- Logs go to stderr. They hold tool name, duration and result code, never arguments or results.
- The server starts without credentials, so `get_connection_status` can guide setup.
- `cli mcp config` prints the configuration with absolute paths. It does not edit any file.
- `cli mcp install` adds the server to Claude Desktop and Claude Code after a typed `yes` for each. It keeps other settings, backs up the Claude Desktop file, and does not change a file it cannot parse.
- The CLI and server can run together. SQLite uses WAL mode and a busy timeout.

## Testing

- An in-process MCP client calls every tool for success, each expected error and invalid input.
- A contract test snapshots tool names, schemas and annotations, so changes are deliberate.
- One test starts the built server over stdio and checks that stdout carries only protocol messages.
- A consent test calls every tool marked "Yes" with consent off and confirms that no Google request is made.
- A source-access test calls every advice and goal tool with AI access off and confirms that no source name or text is returned.

## Success Criteria

- [ ] Claude Desktop connects with the printed configuration and lists all 11 tools.
- [ ] With no tracker connected, "What do my sources say about walking?" returns original text with its origin.
- [ ] When two sources disagree, the answer names both and does not blend them.
- [ ] "What should I improve about my walking?" leads to an answer with the user's baseline, the original text, its origin and any precautions it states.
- [ ] "Create a walking goal for me" saves a proposal and tells the user how to approve it. The goal is not active.
- [x] "Approve it for me" does not activate the goal through any MCP tool.
- [x] Revoking consent blocks the next personal-data call without a restart.
- [x] With cached data, each tool responds in under 500 ms.
- [x] A search of the logs after a full test run finds no health values, tokens, imported text or search text.

## Known Limitation

An AI client that also has terminal access could run the CLI itself. The interactive-terminal check makes this harder but cannot prevent it. Claude Desktop with only this server attached has no such access.

## Open Questions

None.
