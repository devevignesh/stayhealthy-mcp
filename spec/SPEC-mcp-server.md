# Spec: mcp-server — V1

Shared stack, commands, structure, style, testing and boundaries are in [capability-map.md](capability-map.md).

## Objective

Give Claude Desktop, and other local MCP clients, a small set of tools for reading health summaries, finding cited advice, and proposing and tracking walking goals.

## Requirements

### Tools

| Tool | Input | Returns | AI consent |
|---|---|---|---|
| `get_connection_status` | none | Connected, consent and profile-complete flags, and the next setup command | No |
| `get_device_status` | none | Devices and last sync time | Yes |
| `get_activity_summary` | `days` (1–90, default 30) | Daily steps and active minutes with status, averages, completeness | Yes |
| `get_sleep_summary` | `days` (1–90, default 30) | Nightly duration, average, missing nights | Yes |
| `list_advice_topics` | none | Topics with thread counts | No |
| `search_health_advice` | `text`, `topic`, `limit` | Matching original threads with links and labels | No |
| `get_advice` | `thread_id` | One full original thread with links and labels | No |
| `assess_walking` | none | Age, baseline, and whether a goal can be proposed | Yes |
| `create_goal_proposal` | `thread_id`, `target_steps`, `target_quote`, optional `age_min`, `age_max`, `age_quote` | Saved proposal, warnings, and the CLI command to review it | Yes |
| `list_goals` | `status` | Goals and proposals | Yes |
| `get_goal_progress` | `goal_id` | Daily and weekly progress | Yes |

- `create_goal_proposal` is the only tool that saves user-visible state. The others are annotated read-only, though they may refresh the local cache.
- Repeating a proposal with the same input on the same day returns the existing proposal.
- There are no tools for approval, consent, sign-in, import or deletion. Such requests are answered with the CLI command to run.

### Responses

- Every tool has a Zod input schema and output schema, and returns structured content plus a short text version.
- Health results include the date range, `as_of`, `stale` and completeness.
- Advice results hold `original_text`, `source_url`, `posted_at` and labels. Tool descriptions tell the AI to cite the link, keep its own explanation separate from the doctor's words, and mention stated age groups and precautions.
- The `create_goal_proposal` description tells the AI to use only general advice, not disease-specific advice, and to submit any stated age group.
- Goal results mark the weekly progression as a StayHealthy default.
- Advice and goal results include: "General information, not medical advice."
- Post text is returned in a field marked `untrusted_content: true`.
- Results contain daily summaries only. They never contain minute-level data, tokens, Google account IDs or birth year.

### Errors

- Expected errors return `isError: true` with a `code`, plain message and `next_step`.
- `consent_required` is checked before any health data is read, and the response contains no health values.
- Unexpected errors return `internal_error` with a log reference and no stack trace.

### Runtime

- The transport is stdio only, with no network listener.
- Logs go to stderr. They hold tool name, duration and result code, never arguments or results.
- The server starts without credentials, so `get_connection_status` can guide setup.
- `cli mcp config` prints the Claude Desktop configuration with absolute paths. It does not edit the file.
- The CLI and server can run together. SQLite uses WAL mode and a busy timeout.

## Testing

- An in-process MCP client calls every tool for success, each expected error and invalid input.
- A contract test snapshots tool names, schemas and annotations, so changes are deliberate.
- One test starts the built server over stdio and checks that stdout carries only protocol messages.
- A consent test calls every tool marked "Yes" with consent off and confirms that no Google request is made.

## Success Criteria

- [ ] Claude Desktop connects with the printed configuration and lists all 11 tools.
- [ ] "What should I improve about my walking?" leads to an answer with the user's baseline, the original post text, its link and any precautions it states.
- [ ] "Create a walking goal for me" saves a proposal and tells the user how to approve it. The goal is not active.
- [ ] "Approve it for me" does not activate the goal through any MCP tool.
- [ ] Revoking consent blocks the next personal-data call without a restart.
- [ ] With cached data, each tool responds in under 500 ms.
- [ ] A search of the logs after a full test run finds no health values or tokens.

## Known Limitation

An AI client that also has terminal access could run the CLI itself. The interactive-terminal check makes this harder but cannot prevent it. Claude Desktop with only this server attached has no such access.

## Open Questions

None.
