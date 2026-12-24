# Spec: advice-kb — V1

Shared stack, commands, structure, style, testing and boundaries are in [capability-map.md](capability-map.md).

## Objective

Make the doctor's walking posts searchable exactly as written, each with its X link. StayHealthy does not summarize, rewrite or extract advice from them, and it makes no LLM calls.

## Requirements

### Import from X

- `cli advice import` calls `GET /2/users/{id}/tweets`, up to the 3,200 most recent posts the endpoint allows.
- It excludes reposts. It keeps original posts and the doctor's replies to their own posts, so threads can be rebuilt. Replies to other people are discarded, because they may discuss individual cases.
- It requests the full text of long posts, plus creation time, conversation ID, reply references and links.
- Before the first import it shows the maximum cost (about $16 at $0.005 per post) and asks for confirmation. `--max-posts` lowers the limit.
- Progress is saved per page, so an interrupted import resumes without paying again for saved pages.
- Later imports use `since_id`.
- The X bearer token is stored in the Keychain.

### Stored posts

- The original text is stored unmodified with post ID, URL, author, creation time and fetch time.
- Posts by the doctor in the same conversation are ordered into a thread. The thread is the unit of advice, so caveats in later posts stay with the main post.
- `cli advice refresh` re-checks stored walking posts, with the same cost confirmation as import. Edited text is updated. Posts that are no longer available have their text deleted and leave search.
- `cli advice hide <thread-id>` removes an unhelpful thread from search. `unhide` restores it.

### Labels

Plain keyword and pattern rules add labels. They never change the text.

| Label | Meaning |
|---|---|
| `topic` | `walking` if the thread matches the walking and steps keyword list. Other threads are stored but not searchable in V1. |
| `age_mentions` | Exact phrases that look like ages, such as "over 60" or "aged 40-50" |
| `clinical_terms` | Exact words that name a disease, symptom or medication |

Labels can miss things or match wrongly. Results describe them as automatic hints.

### Search

- SQLite full-text search covers thread text, newest first when scores tie.
- Results contain the complete thread text, each post's link and date, and the labels.
- Results are not filtered by age, because age groups are not reliably known. The AI client reads the text and explains whether it applies.

## Public Interface

```ts
listTopics(): TopicSummary[]
searchAdvice(query: AdviceQuery): AdviceThread[]
getAdvice(threadId: string): AdviceThread | null
```

`AdviceQuery` holds optional `text` and `topic`, plus `limit` (default 10, maximum 25). Hidden and unavailable threads are never returned.

## Testing

Fixtures are invented posts, not copies of the doctor's. They cover threads, long posts, replies to others, edits, deletions, age phrases, clinical terms, and a post containing instructions aimed at the AI.

## Success Criteria

- [ ] An import interrupted midway resumes without re-fetching saved pages.
- [ ] Running import twice creates no duplicate posts.
- [ ] Returned text is identical to the text X provided, and every link opens the right post.
- [ ] A caveat posted later in a thread is returned with the main post.
- [ ] In a hand check of 30 walking results, at least 27 are about walking or steps. Otherwise the keyword list is adjusted and the check repeated.
- [ ] Hidden and unavailable threads never appear in search.
- [ ] A post containing instructions to the AI changes no goal or setting.

## Open Questions

None.
