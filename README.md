<img src="assets/icon.svg" width="64" height="64" alt="">

# StayHealthy

Ask Claude about your own health data and the health advice you trust.

StayHealthy is a free, open-source program that runs on your Mac. It gives Claude, or another AI app, two things you choose to share:

- **Advice you trust.** Save advice from a doctor, book or website as a file. Claude can then search it, quote it word for word and say where it came from.
- **Your Fitbit data.** Steps, active minutes and sleep.

You can use either one alone. With both, Claude can also suggest a 4-week walking goal, which starts only if you approve it.

You can ask things like:

> What do my sources say about walking after dinner, and where do they disagree?

> How has my sleep changed over the last 30 days?

> Suggest a walking goal from my sources.

**StayHealthy gives general information, not medical advice.** It does not check or endorse the sources you add. Talk to a clinician before you change your activity because of a health condition.

## How it works

StayHealthy is an MCP server. MCP is a standard way for AI apps to use other programs. Claude starts StayHealthy when it opens, and asks it for data when your question needs it.

You set things up by typing commands in the Terminal app. Claude can read what you allow, but it cannot change your permissions, add sources or approve a goal.

### Your privacy

- Your data is stored on your Mac, in a folder called `.stayhealthy` in your home folder. Google sign-in details are kept in the macOS Keychain.
- StayHealthy has no server of its own and collects nothing about you.
- AI apps (called "AI clients" in the commands) can read nothing until you allow it. You decide separately for your health data and for each advice source.
- Anything Claude reads is sent to its provider, Anthropic, as part of your chat. The same applies to any other AI app you connect.

## What you need

- A Mac. Windows and Linux are not supported.
- [Node.js](https://nodejs.org/en/download) 24.2 or later. To check, run `node --version` in Terminal.
- [Claude Desktop](https://claude.ai/download), or another AI app that supports local MCP servers.
- For health data only: a Fitbit or other wearable that syncs to the Google Health app, and a personal Google account. Work and school accounts do not work.

Advice files take a few minutes to set up. Health data takes longer, because you have to register for access with Google.

## 1. Install

Open Terminal and run these lines one at a time:

```sh
git clone https://github.com/devevignesh/stayhealthy.git
cd stayhealthy
npm ci
npm run build
```

If your Mac offers to install developer tools, accept, then run the line again.

Keep the `stayhealthy` folder where it is, because Claude will use it. Run every command in this guide from inside that folder. If you open a new Terminal window, go back to it with `cd` first.

Next, do step 2, step 3 or both, then step 4.

## 2. Add advice files

This needs no account and no internet connection.

1. Save some advice as a text file. To try it out, this makes a small example in your Documents folder:

   ```sh
   echo "Try a ten minute walk after dinner." > ~/Documents/walking.md
   ```

2. Add the file. Put the real author and web address if you have them, or leave those parts out.

   ```sh
   npm run cli -- source add file ~/Documents/walking.md --author "Dr. Example" --url https://example.com
   ```

   StayHealthy copies the text and never changes your file. It then asks whether AI apps may read this source. Type `yes` if you want Claude to use it.

3. Check that you can find it:

   ```sh
   npm run cli -- advice search walk
   ```

The source is named after the file, so this one is `walking`. You can change your answer about AI apps at any time:

```sh
npm run cli -- source ai-access walking on
```

For many pieces of advice at once, see [More about advice files](#more-about-advice-files).

## 3. Connect your health data

Google requires an app to be registered before it can read health data. StayHealthy does not share one registration between everyone, so you create your own. You do this once.

### Prepare your Google account

1. Open the Google Health app on your phone, sign in with your personal Google account, and check that it shows your data.
2. In a browser, open the [Google Cloud console](https://console.cloud.google.com/projectcreate) with the same account and create a project. Any name works, such as `my-stayhealthy`. Keep this project selected at the top of the page for the next steps.
3. Open the [Google Health API page](https://console.cloud.google.com/apis/library/health.googleapis.com) and click **Enable**.
4. Open [Google Auth Platform](https://console.cloud.google.com/auth/branding). If asked to get started, enter an app name and your email address, and choose **External** as the audience.
5. Open [Audience](https://console.cloud.google.com/auth/audience). Check that the publishing status is **Testing**. Under **Test users**, add your own Google address and save.
6. Open [Data Access](https://console.cloud.google.com/auth/scopes) and click **Add or remove scopes**. Search for "Google Health API", select these three, click **Update**, then **Save**:
   - `.../auth/googlehealth.activity_and_fitness.readonly`
   - `.../auth/googlehealth.sleep.readonly`
   - `.../auth/googlehealth.settings.readonly`
7. Open [Clients](https://console.cloud.google.com/auth/clients), click **Create client**, choose **Desktop app** and create it. Copy the client ID and the client secret now, because Google shows the full secret only once.

Google sometimes renames these pages. Its [setup guide](https://developers.google.com/health/setup) has the current names. That guide describes a web app, but StayHealthy needs a **Desktop app** client.

### Sign in

1. Give StayHealthy the client ID. Replace the text inside the quotes:

   ```sh
   export GOOGLE_CLIENT_ID="paste-your-client-id-here"
   ```

2. Run this line, paste the client secret and press Return. Nothing appears as you paste.

   ```sh
   read -rs GOOGLE_CLIENT_SECRET && export GOOGLE_CLIENT_SECRET
   ```

3. In the same window, sign in. Your browser opens. Google may warn that it has not verified the app, which is expected because the app is your own. Continue, and tick all the boxes.

   ```sh
   npm run cli -- auth google
   ```

   StayHealthy saves the client ID and secret in the Keychain, so you do not need to enter them next time.

4. Check that your data arrives:

   ```sh
   npm run cli -- devices
   npm run cli -- sync
   ```

5. If you want AI apps to read your health summaries, allow it:

   ```sh
   npm run cli -- consent ai grant
   ```

### Sign in again each week

Google ends the sign-in after 7 days while your app is in Testing. When Claude says the Google sign-in has expired, run `npm run cli -- auth google` again. Your data and choices are kept.

## 4. Connect Claude

1. Copy the settings Claude needs:

   ```sh
   npm run --silent cli -- mcp config | pbcopy
   ```

2. In Claude Desktop, open the **Claude** menu at the top of the screen, then **Settings > Developer > Edit Config**. This shows a file called `claude_desktop_config.json`. Open it in a text editor.
3. If the file is empty or contains only `{}`, replace everything with what you copied. If it already has settings, keep them and add only the `"stayhealthy": { ... }` part inside `"mcpServers"`, with a comma between entries.
4. Save the file. Quit Claude completely with Command-Q, then open it again.
5. Ask: "What do my sources say about walking?" or "How many steps did I average this month?" Claude may ask permission to use StayHealthy the first time.

Other AI apps use a similar settings file. Run the command without `| pbcopy` to see the program and path they need.

## 5. Set a walking goal

This is optional. It needs your health data (step 3) and at least one advice source that AI apps can read. The source must state a number of daily steps, such as "aim for 8,000 steps a day".

1. Answer three questions about your birth year, sex (optional) and safety:

   ```sh
   npm run cli -- profile set
   ```

   If a clinician told you to limit activity, or walking may be unsafe for you, StayHealthy does not propose goals.

2. Ask Claude: "Propose a walking goal from my sources." The target must be quoted word for word from one source. StayHealthy checks the quote and works out the weekly steps.

3. Review the proposal within 7 days. You see the calculation, the full original text and any warnings, then approve or reject it. Claude cannot do this for you.

   ```sh
   npm run cli -- goals review
   ```

4. The goal starts the next day. Ask Claude: "How is my walking goal going?"

| To | Run |
|---|---|
| See your goals and proposals | `npm run cli -- goals list` |
| End the active goal | `npm run cli -- goals cancel` |

- You need steps recorded on at least 14 of the last 28 days. The starting point is your median for those days.
- Each week adds 500 steps until the source's target is reached. If you already walk that much, the target stays the same for all four weeks.
- A week is met with 5 days on target. These two rules are StayHealthy defaults, not medical guidance.
- StayHealthy checks that the number is in the text. It cannot check that the advice is sound or right for you.

## More about advice files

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

## Stop or delete

| To | Run |
|---|---|
| Stop AI apps reading a source | `npm run cli -- source ai-access <name> off` |
| Delete a source and its text | `npm run cli -- source remove <name>` |
| Stop AI apps reading your health data | `npm run cli -- consent ai revoke` |
| Remove the Google sign-in and synced health data | `npm run cli -- disconnect google` |
| Also end the permission at Google | `npm run cli -- disconnect google --revoke` |
| Delete everything StayHealthy stored | `npm run cli -- data delete-all` |

- Turning off AI access works at once, without restarting Claude. It cannot take back what Claude has already read.
- `disconnect google` also removes the OAuth client, so provide it again at the next sign-in. AI access to health data stays on until you revoke it, and your advice sources, profile and goals are kept, including the average steps each goal started from.
- Deleting a source also deletes its quotes from your goals. An active goal continues.
- `--revoke` may sign out other apps that use the same Google Cloud project. Without it, you can remove the permission at [Google's connections page](https://myaccount.google.com/connections).
- Quit Claude before `data delete-all`, and remove StayHealthy from its configuration. Otherwise the server creates an empty folder when it next starts.

## Reading the results

- **Not worn** and **not synced** days are unknown. They are never counted as zero steps.
- Wearing the device for part of a day cannot be detected, so that day counts in full and lowers the average.
- Days follow your Mac's time zone, so travel can shift a day.
- If Google cannot be reached, stored data is returned and marked as possibly out of date.

## If something goes wrong

| What you see | What to do |
|---|---|
| `command not found: npm` | Install [Node.js](https://nodejs.org/en/download), then open a new Terminal window. |
| `Missing script` or `Could not read package.json` | You are in another folder. Use `cd` to go to the `stayhealthy` folder. |
| Claude does not list StayHealthy | Run `npm run build`, check the settings file for a missing comma or bracket, then quit Claude with Command-Q and reopen it. Its logs are in `~/Library/Logs/Claude`. |
| StayHealthy stops working after you move its folder or update Node.js | Repeat steps 1 and 4 without the `git clone` line. The settings contain the full path to both. |
| Claude says it needs your consent, or finds no advice | Run `npm run cli -- consent ai grant` for health data, or `npm run cli -- source ai-access <name> on` for a source. |
| The account is not linked to Google Health | Open the Google Health app, sign in with the same Google account, then sign in here again. |
| Google Health refused the request | Check that the Google Health API is enabled in the project you created. |
| Google says access is blocked | Add your Google address as a test user on the Audience page. |
| Google rejected the OAuth client | Check the client ID and secret, and that its type is Desktop app. |
| Today's steps are missing or low | Open the Google Health app so your wearable syncs, then run `npm run cli -- sync`. |

For all commands, run `npm run cli -- --help`.

To update StayHealthy, run `git pull`, `npm ci` and `npm run build`, then restart Claude.

## Develop

StayHealthy is written in TypeScript and stores its data in SQLite.

```sh
npm test               # Offline, needs no account
npm run test:coverage
npm run test:live      # Reads your real account, prints no values
npm run typecheck
npm run lint
```

Run `npm run build` after a change, because Claude uses the built server. The specs are in [spec/](spec/capability-map.md).

If you report a problem, leave out health data, private advice text and sign-in details.

## License

[MIT](LICENSE). You can use, change and share StayHealthy, as long as you keep the license notice. The license covers this software, not the advice files you add.
