# Spec: x-source — V1

Status: deferred 2026-12-25. Not part of V1 and not built. Users add any source as a file instead. Replaces the X import section of the earlier advice-kb spec.

Shared stack, commands, structure, style, testing and boundaries are in [capability-map.md](capability-map.md).

## Objective

Let users add public X accounts of their choice as advice sources. This module is optional: StayHealthy is fully usable without it. It fetches posts and hands them to [advice-kb](SPEC-advice-kb.md), which stores, labels and searches them.

## Requirements

### Setup

- Users bring their own X developer app, accept X's terms and pay X directly. StayHealthy ships no shared credentials.
- `auth x` saves the bearer token from `X_BEARER_TOKEN` to the Keychain. `disconnect x` removes it and keeps imported posts. `data delete-all` removes both.

### Add an account

- `source add x @handle [--max-posts N]` works for any public account. Before any paid request it shows the maximum cost and asks for `yes`: $0.010 for the account lookup and $0.005 per post, so about $16 for the 3,200-post maximum.
- The first import defaults to 200 posts, about $1. `source sync @handle --max-posts N` continues further back.
- The account is stored by user ID, so a changed handle does not break it.
- Protected, suspended and missing accounts are refused with a clear message.

### Import

- It calls `GET /2/users/{id}/tweets`, which reaches at most the 3,200 most recent posts.
- It excludes reposts. It keeps original posts and the author's replies to their own posts. Replies to other people are discarded without being stored, because they may discuss individual cases. X still charges for them, and the summary shows how many there were.
- It requests the full text of long posts, plus creation time, conversation ID, reply references and links.
- Progress is saved per page, so an interrupted import resumes without paying again for saved pages.
- Later syncs fetch only newer posts and any unfinished older range.
- An edited post keeps one record, even though X gives each edit a new ID.
- Posts by the author in one conversation form one advice item in order, so later caveats stay with the main post.

### Cost control

- `source sync` never spends money without a shown maximum and a typed `yes`. Without an interactive terminal it skips X accounts, syncs files and says so.
- No MCP tool can start a paid request.

### Keep posts current

- X requires stored posts to be changed or deleted when they change on X. `source sync @handle --recheck` re-checks every stored post of that account, with the same cost confirmation.
- Edited text is updated. A post is deleted only when X says that post is unavailable, never because of an outage, a rate limit or an incomplete reply.
- If an item loses a post, the rest stays searchable and results say it is incomplete.
- `source list` shows when each account was last re-checked and warns after 30 days. The 30 days is a StayHealthy default, not an X rule.

## Risks

| Risk | Handling |
|---|---|
| X's terms do not address passing posts to an AI client, and they restrict modifying or redistributing posts ([policy](https://docs.x.com/developer-terms/policy), [agreement](https://docs.x.com/developer-terms/agreement)) | X is optional and each user brings their own app. The repository holds no posts, and text stays unmodified and linked. AI access is off by default, and `source add x` states this uncertainty. It remains unresolved: ask X before promoting this feature publicly. |
| X forbids storing health information inferred about X users ([restricted uses](https://docs.x.com/developer-terms/restricted-use-cases)), and influencers often post about their own health | Clinical and age matches are not stored and describe the text, not the author. |

## Testing

Fixtures are invented posts. They cover threads, long posts, replies to others, edits, deletions, protected accounts, rate limits, exhausted credits and interrupted imports for two accounts.

## Success Criteria

- [ ] Two accounts can be imported, searched together, searched separately and removed independently.
- [ ] An interrupted import resumes without re-fetching saved pages.
- [ ] Syncing twice creates no duplicate posts, including after an edit.
- [ ] Returned text is identical to the text X provided, and every link opens the right post.
- [ ] A caveat posted later in a thread is returned with the main post.
- [ ] No paid request is made before the cost is shown and accepted.
- [ ] The amount X charges for a trial of at most 200 posts matches the estimate.
- [ ] In a hand check of 30 results for the `walking` topic, at least 27 are about walking or steps. Otherwise the keyword list is adjusted and the check repeated.
- [ ] The token never appears in the database, logs or error messages.

## Open Questions

1. Does X charge extra for the full text of long posts? The pricing page lists "Note: Read" separately. The trial settles this.
