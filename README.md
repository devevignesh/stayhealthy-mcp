<img src="assets/icon.svg" width="64" height="64" alt="">

# StayHealthy

Lets Claude, or another AI client on your Mac, read two things you choose to share:

- **Advice you trust**, from files you add. Answers quote the original text and name its source.
- **Your Fitbit data**: steps, active minutes and sleep.

Each works without the other. StayHealthy is a local MCP server for one person. Walking goals, which combine the two, are planned but not built yet.

Everything is stored in `~/.stayhealthy` on your Mac, and sign-in tokens stay in the macOS Keychain. An AI client gets nothing until you allow it. What it then reads goes to that AI provider.

StayHealthy gives general information, not medical advice. It does not check or endorse the sources you add.

## Install

You need a Mac and Node.js 24.2 or later.

```sh
npm ci
npm run build
```

Then set up advice files, a health tracker, or both.

## Add advice files

This needs no account and no network.

```sh
npm run cli -- source add file ~/Documents/walking.md --author "Dr. Example" --url https://example.com
npm run cli -- advice search walking
```

StayHealthy copies the text and never changes your file. It asks whether AI clients may read the source. The default is no, and you can change it later:

```sh
npm run cli -- source ai-access walking on
```

A `.md` or `.txt` file is one piece of advice. For many pieces with their own author, link and date, use a `.json` file:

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

Only `id` and `documents` are required. Keep each `id` the same when you edit the file, so updates match. Files can be up to 10 MB, and each item up to 50,000 characters.

| To | Run |
|---|---|
| See your sources | `npm run cli -- source list` |
| Read changed files again | `npm run cli -- source sync` |
| Leave a source out of search, or bring it back | `npm run cli -- source disable <name>` or `enable` |
| Leave out one item, or bring it back | `npm run cli -- advice hide <advice-id>` or `unhide` |

- Search finds items that contain every word you type, ignoring common ones such as "how" and "the". If there are none, it shows items with some of the words and says so. In languages written without spaces, such as Chinese, it often misses words inside a sentence.
- Topics, ages and clinical words are automatic hints and can be wrong or incomplete.
- Only add text you have the right to use.

## Connect a health tracker

You need a wearable that syncs to the Google Health app.

1. Prepare Google Cloud:
   - Create a project and enable the Google Health API.
   - Set the app to External and Testing, and add your Google account as a test user.
   - Add the read-only scopes for activity and fitness, sleep, and settings.
   - Create an OAuth client of type Desktop app.
2. Sign in. The first time, provide the OAuth client. It is then saved in the Keychain.

   ```sh
   export GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=...
   npm run cli -- auth google
   ```

3. Check that your data arrives:

   ```sh
   npm run cli -- devices
   npm run cli -- sync
   ```

4. Allow AI clients to read your health summaries:

   ```sh
   npm run cli -- consent ai grant
   ```

## Connect Claude

```sh
npm run --silent cli -- mcp config
```

Add the printed `stayhealthy` entry to `claude_desktop_config.json` (Claude Desktop: Settings > Developer > Edit Config), then quit and reopen Claude.

Ask Claude: "What do my sources say about walking?" or "How many steps did I average this month?"

## Sign in to Google again each week

While the Google app is in Testing, sign-in expires after 7 days. Claude then reports that the Google sign-in has expired. Run `npm run cli -- auth google` again. Your data and AI access are kept.

## Stop or delete

| To | Run |
|---|---|
| Stop AI clients reading a source | `npm run cli -- source ai-access <name> off` |
| Delete a source and its text | `npm run cli -- source remove <name>` |
| Stop AI clients reading your health data | `npm run cli -- consent ai revoke` |
| Remove the Google sign-in and synced health data | `npm run cli -- disconnect google` |
| Also end the permission at Google | `npm run cli -- disconnect google --revoke` |
| Delete everything StayHealthy stored | `npm run cli -- data delete-all` |

- Turning off AI access works at once, without restarting Claude. It cannot take back what Claude has already read.
- `disconnect google` also removes the OAuth client, so provide it again at the next sign-in. AI access to health data stays on until you revoke it, and your advice sources are kept.
- `--revoke` may sign out other apps that use the same Google Cloud project. Without it, you can remove the permission at [Google's connections page](https://myaccount.google.com/connections).
- Quit Claude before `data delete-all`, and remove StayHealthy from its configuration. Otherwise the server creates an empty folder when it next starts.

## Reading the results

- **Not worn** and **not synced** days are unknown. They are never counted as zero steps.
- Wearing the device for part of a day cannot be detected, so that day counts in full and lowers the average.
- Days follow your Mac's time zone, so travel can shift a day.
- If Google cannot be reached, stored data is returned and marked as possibly out of date.

## Develop

```sh
npm test               # Offline, needs no account
npm run test:coverage
npm run test:live      # Reads your real account, prints no values
npm run typecheck
npm run lint
```

Run `npm run build` after a change, because Claude uses the built server. The specs are in [spec/](spec/capability-map.md).
