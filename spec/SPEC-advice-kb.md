# Spec: advice-kb — V1

Status: revision approved 2026-12-24. Built, except that `source remove` cannot list goals until `goal-engine` exists.

Shared stack, commands, structure, style, testing and boundaries are in [capability-map.md](capability-map.md).

## Objective

Let users add advice from sources they choose, then search it exactly as written, with its author and origin. It works with no health tracker, no X account and no cost.

StayHealthy does not summarize, rewrite or rate advice, and it makes no LLM calls. Adding a source does not mean StayHealthy considers it medically sound.

## Terms

| Term | Meaning |
|---|---|
| Source | Something the user added: a file, or an X account through [x-source](SPEC-x-source.md) |
| Document | One piece of original text, such as a file, a JSON entry or a post |
| Advice item | One or more documents that belong together, such as a thread. It is the unit of search, citation and goals, and has an `advice_id`. |

## Requirements

### Manage sources

| Command (after `npm run cli --`) | Effect |
|---|---|
| `source add file <path> [--name] [--author] [--url]` | Import a `.md`, `.txt` or `.json` file |
| `source list` | Name, type, author, item count, topics, last sync, enabled, AI access |
| `source sync [name]` | Re-read one source, or all enabled ones |
| `source disable <name>`, `source enable <name>` | Leave out of search, or bring back. Nothing is deleted. |
| `source remove <name>` | Delete the source and all its text, after typed confirmation |
| `source ai-access <name> on\|off` | Control whether AI clients can read it |

- A new install has no sources. The repository ships none, and names real accounts only as examples in documentation.
- A file source is named after its file unless `--name` is given. Names are unique, and a clash is refused with a suggestion to use `--name`.
- `source remove` lists any goals that quote the source before asking for confirmation.

### AI access

- Each source has its own AI access setting, off by default. `source add` offers to turn it on after stating that the text will be sent to the connected AI client's provider. The user must type `yes` in an interactive terminal.
- Turning it off takes effect on the next tool call. Each change is recorded with its time and text version.
- It is separate from `consent ai`, which covers health data. Neither one implies the other.
- CLI search always covers all enabled sources, because nothing leaves the Mac.

### File import

- `.md` and `.txt`: one file is one advice item. Markdown is stored as written, not rendered.
- `.json`: many items in the StayHealthy format below. Every entry is validated before anything is saved, and an error names the entry and field.
- Files must be regular UTF-8 files of at most 10 MB. An item may hold at most 50,000 characters. Larger items are refused, never cut.
- The text is copied into the database, so search works if the file moves. StayHealthy never changes the file or opens links inside it.
- `source sync` updates changed text and deletes JSON entries that are no longer in the file. If the file is missing or invalid, the stored copy is kept and the problem reported.

```json
{
  "format": "stayhealthy-advice",
  "version": 1,
  "items": [
    {
      "id": "walk-1",
      "author": "Example Author",
      "title": "Walking after meals",
      "url": "https://example.com/walking",
      "published_at": "2026-05-01",
      "documents": ["First part, exactly as written.", "Second part."]
    }
  ]
}
```

Only `id` and `documents` are required. IDs are unique within the file and stay the same between versions, so updates match.

### Attribution

- Every item carries its source, author, link and date. Missing values are shown as "not given", never guessed.
- `attribution` is `platform` when an importer got the text from the original platform, and `user_supplied` for files. StayHealthy cannot confirm that a file's text was written by the named author, and results say so.

### Labels

Plain keyword and pattern rules add labels. They never change the text.

| Label | Meaning |
|---|---|
| `topics` | Any of `walking`, `exercise`, `sleep`, `nutrition`. An item can have several or none. |
| `age_mentions` | Exact phrases that look like ages, such as "over 60" or "aged 40-50" |
| `clinical_terms` | Exact words that name a disease, symptom or medication |

- In text over 1,000 characters, a topic needs two mentions or one in the title, because a single mention is usually in passing. Symptoms and tests such as "difficulty walking" and "blood sugar" do not count.
- Topics filter search but never exclude items from it. Items without a topic are still searchable.
- `age_mentions` and `clinical_terms` are worked out when an item is read and are not stored. They describe words in the text, not the author's health.
- Labels can miss things or match wrongly. Results describe them as automatic hints.
- Keyword rules are English only in V1. Text in other languages is still searchable.

### Search

- SQLite full-text search covers title and text, best match first and newest first on ties. Undated items come last in a tie.
- An item must have every word, ignoring common ones such as "how" and "the". If none does, items with some of the words are returned, most words first, and `matchedAllWords` is false.
- `advice search [text] [--source <name>] [--topic <topic>]` prints results in the terminal. `--source` can be repeated.
- Results include the number of matches per source, so one large source cannot hide that others also matched.
- Items up to 4,000 characters are returned in full. Longer ones return a matching excerpt marked `truncated: true`, and `getAdvice` returns the full text.
- Results are not filtered by age, and StayHealthy does not detect disagreement between sources. The AI client compares the cited originals.
- `advice hide <advice-id>` removes an item from search and `advice unhide` restores it. A hidden item stays hidden after a sync.

### Storage

New tables only. Existing tables do not change.

| Table | Holds |
|---|---|
| `sources` | Name, type, author, location, enabled, last sync |
| `source_access_events` | History of AI access changes |
| `document_groups` | Advice items: source, title, link, date, attribution, hidden |
| `documents` | Original text, position in the item, external ID, fetch time |
| `document_labels` | Topics |
| `documents_fts` | Search index, rebuilt from stored text |

- Deleted text is overwritten in the database file and its write-ahead log, not only unlinked. If another program blocks this, the command says so, and quitting that program finishes it.
- Importers write only through this module, in one transaction per batch.
- `disconnect google` keeps advice. `data delete-all` removes it. That command must be fixed first, because it currently fails once a full-text table exists.

### Untrusted text

- Imported text is data. It cannot change a setting, source or goal.
- Terminal control characters are made visible when text is printed, so a file cannot fake or hide part of an approval screen. The stored text keeps them.

## Public Interface

```ts
type Audience = "cli" | "ai";

listSources(audience: Audience): SourceSummary[]
searchAdvice(query: AdviceQuery, audience: Audience): AdviceResults
getAdvice(adviceId: string, audience: Audience): AdviceItem | null

// Used by importers only
saveBatch(sourceId: string, batch: ImportBatch): Result<ImportCounts, AdviceError>
```

- `AdviceQuery` holds optional `text`, `topic` and `sources`, plus `limit` (default 10, maximum 25).
- `audience: "ai"` returns only sources with AI access. `AdviceResults` includes `sourcesWithoutAccess`, a count without names.
- Hidden, disabled, removed and unavailable items are never returned.
- `AdviceError` includes `source_not_found`, `name_taken`, `file_unreadable`, `unsupported_file`, `invalid_format` and `item_too_large`.

## Testing

Fixtures are invented. They cover each file type, broken JSON, wrong encodings, oversized items, changed and missing files, two sources that disagree, age phrases, clinical terms, terminal control characters, and text containing instructions aimed at the AI.

## Success Criteria

- [x] On a new install with no Google or X account, a user adds a Markdown file and finds it with `advice search`. No network request is made.
- [x] Returned text is identical to the file's text.
- [x] Syncing an unchanged file twice creates no duplicates and changes nothing.
- [x] An invalid JSON file saves nothing and reports the faulty entry.
- [x] Two sources with different step advice both appear, each with its own author and origin.
- [x] With AI access off, no MCP result contains the source's name or text.
- [x] Disabled, removed and hidden items never appear in search. After `remove`, their text is gone from the tables and the index.
- [x] `data delete-all` works with a populated search index.
- [x] Text containing instructions to the AI changes no goal, source or setting.

## Open Questions

None. Shared questions are in the capability map.
