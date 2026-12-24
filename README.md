<img src="assets/icon.svg" width="64" height="64" alt="">

# StayHealthy

Lets Claude, or another AI client on your Mac, read your Fitbit steps, active minutes and sleep. It is a local MCP server for one person. Walking advice and goals are planned but not built yet.

StayHealthy only reads from Google Health. Health data stays in `~/.stayhealthy` on your Mac, and sign-in tokens stay in the macOS Keychain. An AI client gets nothing until you allow it. Data it then reads goes to that AI provider.

## Set up

You need a Mac, Node.js 24.2 or later, and a wearable that syncs to the Google Health app.

1. Prepare Google Cloud:
   - Create a project and enable the Google Health API.
   - Set the app to External and Testing, and add your Google account as a test user.
   - Add the read-only scopes for activity and fitness, sleep, and settings.
   - Create an OAuth client of type Desktop app.
2. Install and build:

   ```sh
   npm ci
   npm run build
   ```

3. Sign in. The first time, provide the OAuth client. It is then saved in the Keychain.

   ```sh
   export GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=...
   npm run cli -- auth google
   ```

4. Check that your data arrives:

   ```sh
   npm run cli -- devices
   npm run cli -- sync
   ```

5. Allow AI access, then print the Claude Desktop configuration:

   ```sh
   npm run cli -- consent ai grant
   npm run --silent cli -- mcp config
   ```

   Add the printed `stayhealthy` entry to `claude_desktop_config.json` (Claude Desktop: Settings > Developer > Edit Config), then quit and reopen Claude.

Ask Claude: "How many steps did I average this month?"

## Sign in again each week

While the Google app is in Testing, sign-in expires after 7 days. Claude then reports that the Google sign-in has expired. Run `npm run cli -- auth google` again. Your data and AI access are kept.

## Stop or delete

| To | Run |
|---|---|
| Stop AI clients reading your data | `npm run cli -- consent ai revoke` |
| Remove the Google sign-in and synced health data | `npm run cli -- disconnect google` |
| Also end the permission at Google | `npm run cli -- disconnect google --revoke` |
| Delete everything StayHealthy stored | `npm run cli -- data delete-all` |

- Revoking AI access works at once, without restarting Claude. It cannot take back what Claude has already read.
- `disconnect google` also removes the OAuth client, so provide it again at the next sign-in. AI access stays on until you revoke it.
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
