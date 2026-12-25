# Implementation Plan: advice-kb

Source spec: [spec/SPEC-advice-kb.md](../spec/SPEC-advice-kb.md), with [spec/SPEC-delta-optional-tracker.md](../spec/SPEC-delta-optional-tracker.md) and the three advice tools from [spec/SPEC-mcp-server.md](../spec/SPEC-mcp-server.md). Shared rules: [spec/capability-map.md](../spec/capability-map.md).

Checklist: [advice-kb-todo.md](advice-kb-todo.md). Status: approved 2026-12-24.

## Overview

Let anyone add their own Markdown, text or JSON advice files, search them, and choose which ones Claude can read. No tracker, X account, network access or new dependency is needed. `x-source` and `goal-engine` are planned separately.

## Dependency Graph

```text
T16 storage that really deletes
 └─ T17 add and list text files
     └─ T18 search ── Checkpoint E (you try your own file)
         ├─ T19 JSON files
         │   └─ T20 sync
         ├─ T21 topics and labels
         ├─ T22 disable, hide, remove
         └─ T23 AI access
             └─ T24 advice tools (also needs T21, T22)
                 └─ T25 optional tracker status
                     └─ T26 final checks (needs all) ── Checkpoint F
```

Built in number order.

## Architecture Decisions

- **Deletion comes first.** In a scratch database, deleted text was still readable in the database file afterwards, even after a checkpoint. It was gone with SQLite's `secure_delete`, the search index's own `secure-delete` option and a log checkpoint. T16 turns on all three.
- **One place decides what is visible.** Search, topics, sources and `getAdvice` share one filter for disabled, hidden and AI access. Callers must say whether they are `cli` or `ai`, so an MCP tool cannot forget the check.
- **AI access is checked before and after a read**, like health consent today, so turning it off mid-request still works.
- **Importers do not touch tables.** Files go through `saveBatch`, the same function `x-source` will use.
- **Typed text is never search syntax.** Words are quoted before they reach SQLite.
- **The migration only adds tables.** Existing sign-ins, consent and health data stay. There is no down migration, as with earlier ones.

## Tasks

Every task also requires `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` to pass, and gets its own commit. Tests are offline and use invented text.

### Phase 5: Add and search

#### T16: Storage that really deletes

- **Acceptance**
  - A migration adds the six advice tables. Upgrading a database with consent and health rows keeps them.
  - `data delete-all` works with a filled search index. Today it fails.
  - Text deleted from a table and the index is no longer found in the bytes of the database or its log.
- **Verify:** `npm test -- src/db src/cli/data.test.ts`
- **Depends on:** none
- **Files:** `src/db/schema.ts`, `src/db/connection.ts`, its test, `src/cli/data.test.ts` (plus migration)
- **Size:** M

#### T17: Add and list text files

- **Acceptance**
  - `source add file` imports `.md` and `.txt` with `--name`, `--author` and `--url`. Stored text equals the file's text.
  - Folders, other file types, bad UTF-8, files over 10 MB, items over 50,000 characters and used names are refused, and nothing is saved.
  - `source list` shows each source, with a missing author as "not given" and AI access off.
- **Verify:** `npm test -- src/advice-kb src/cli/source.test.ts`
- **Depends on:** T16
- **Files:** `src/advice-kb/store.ts`, `src/advice-kb/file-import.ts`, `src/advice-kb/index.ts`, `src/cli/source.ts`, `src/cli/index.ts` (plus tests)
- **Size:** M

#### T18: Search

- **Acceptance**
  - `advice search` finds items across sources, best match first, then newest, then undated. `--source` narrows it and can be repeated.
  - Results show origin, attribution, matches per source and marked excerpts for long items.
  - Quotes and search operators are safe to type. Terminal control characters in imported text are made visible.
- **Verify:** `npm test -- src/advice-kb/search.test.ts src/cli/advice.test.ts`
- **Depends on:** T17
- **Files:** `src/advice-kb/search.ts`, its test, `src/cli/advice.ts`, its test, `src/cli/printable.ts`
- **Size:** M

#### Checkpoint E: your own file

- [ ] You add one real file, and `advice search` finds it with the right text and origin.

This does not pause the build.

### Phase 6: Manage sources

#### T19: JSON files

- **Acceptance**
  - A valid file imports every entry, with several documents kept in order as one item.
  - An invalid file saves nothing and names the faulty entry and field. Duplicate IDs are refused.
- **Verify:** `npm test -- src/advice-kb/json-format.test.ts src/advice-kb/file-import.test.ts`
- **Depends on:** T18
- **Files:** `src/advice-kb/json-format.ts`, its test, `src/advice-kb/file-import.ts`, its test
- **Size:** S

#### T20: Sync

- **Acceptance**
  - `source sync [name]` updates changed text and the index. An unchanged file changes nothing.
  - Entries no longer in a JSON file are deleted. A missing or invalid file keeps the stored copy and reports the problem.
  - One failing source does not stop the others, and the exit code is non-zero.
- **Verify:** `npm test -- src/advice-kb/sync.test.ts src/cli/source.test.ts`
- **Depends on:** T19
- **Files:** `src/advice-kb/sync.ts`, its test, `src/advice-kb/store.ts`, `src/cli/source.ts`, its test
- **Size:** M

#### T21: Topics and labels

- **Acceptance**
  - Walking, exercise, sleep and nutrition topics come from plain rules. `--topic` filters, and items without a topic stay searchable.
  - Age and clinical matches return exact words, are not stored, and handle near misses such as "60 minutes".
  - Topics are recalculated when the rules change.
- **Verify:** `npm test -- src/advice-kb/labels.test.ts src/advice-kb/search.test.ts`
- **Depends on:** T18
- **Files:** `src/advice-kb/labels.ts`, its test, `src/advice-kb/store.ts`, `src/advice-kb/search.ts`, `src/cli/advice.ts`
- **Size:** M

#### T22: Disable, hide and remove

- **Acceptance**
  - Disabled sources and hidden items leave every read, and can be restored. Hidden items stay hidden after a sync.
  - `source remove` needs typed confirmation in an interactive terminal. The text is then gone from the tables, index and file bytes, and other sources are untouched.
- **Verify:** `npm test -- src/advice-kb/manage.test.ts src/cli/source.test.ts src/cli/advice.test.ts`
- **Depends on:** T20
- **Files:** `src/advice-kb/manage.ts`, its test, `src/advice-kb/search.ts`, `src/cli/source.ts`, `src/cli/advice.ts`
- **Size:** M

### Phase 7: Claude

#### T23: AI access per source

- **Acceptance**
  - Access is off by default. `source add` offers it, and `source ai-access <name> on|off` changes it. Turning it on needs a typed `yes` in an interactive terminal.
  - Reads for `ai` leave out other sources and return only their count. Health consent has no effect on this, or the reverse.
  - Each change is recorded with its time and text version. A new text version turns access off until the user agrees again.
- **Verify:** `npm test -- src/advice-kb/access.test.ts src/cli/source.test.ts`
- **Depends on:** T22
- **Files:** `src/advice-kb/access.ts`, its test, `src/advice-kb/search.ts`, `src/cli/source.ts`, its test
- **Size:** M

#### T24: Advice tools

- **Acceptance**
  - `list_advice_sources`, `search_health_advice` and `get_advice` match the spec, including `untrusted_content: true` and "General information, not medical advice."
  - They work without a Google sign-in. With no readable source they return `no_readable_sources` and the command to run.
  - A disagreement returns both sources separately. Instructions inside imported text change nothing.
- **Verify:** `npm test -- src/mcp-server/tools/advice.test.ts`
- **Depends on:** T21, T23
- **Files:** `src/mcp-server/tools/advice.ts`, its test, `src/mcp-server/server.ts`, `src/mcp-server/index.ts`, `src/mcp-server/errors.ts` (plus the contract snapshot)
- **Size:** M

#### T25: Optional tracker status

- **Acceptance**
  - `get_connection_status` returns the two advice counts and follows the delta spec's table for `next_step`.
  - Existing fields and all health tools behave as before.
- **Verify:** `npm test -- src/mcp-server`
- **Depends on:** T24
- **Files:** `src/mcp-server/tools/connection-status.ts`, `src/mcp-server/server.test.ts`, `spec/SPEC-delta-optional-tracker.md`, `spec/SPEC-mcp-server.md` (plus the contract snapshot)
- **Size:** S

#### T26: Final checks and guide

- **Acceptance**
  - The contract snapshot covers all 7 tools. The privacy test finds no imported text, source names or search text in logs or errors.
  - A test adds a file and searches it with networking blocked and no credentials.
  - The README describes the tracker and files as separate, optional setups, with the JSON format.
- **Verify:** `npm run test:coverage && npm run build`
- **Depends on:** T16–T25
- **Files:** `tests/integration/contract.test.ts`, `tests/integration/privacy.test.ts`, `tests/integration/advice-offline.test.ts`, `README.md`
- **Size:** M

#### Checkpoint F: module complete

- [ ] Every advice-kb and delta success criterion is checked.
- [ ] In Claude, "What do my sources say about walking?" returns your file's text with its origin.
- [ ] You approve before `x-source` is planned.

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| A running Claude server blocks the log checkpoint, so deleted text stays in the log | Medium | The command says so, and quitting Claude finishes it. Tested in T16. |
| The new tables break an existing database | High | The migration only adds tables, and T16 tests an upgrade with existing rows. |
| Keyword topics mislabel items | Low | Topics only filter. Everything stays searchable. |
| Imported text tries to steer Claude | Medium | Marked untrusted. No MCP tool can change a source, setting or goal. |

## Open Questions

None.
