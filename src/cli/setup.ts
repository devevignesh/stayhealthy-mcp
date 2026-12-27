import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  explainHealthError,
  type GoogleClient,
  type HealthConnector,
} from "../health-connector/index.js";
import {
  type ClientFile,
  type Downloads,
  openDownloads,
  readClientFile,
} from "./google-client.js";
import type { CliIo } from "./io.js";

/** Google's one-page form for an app that only its creator can use. */
export const PERSONAL_CLIENT_URL =
  "https://console.cloud.google.com/auth/overview/personal?clientType=desktop&isAgent=true";

export const enableApiUrl = (projectId: string | null) => {
  const url = new URL("https://console.cloud.google.com/flows/enableapi");
  url.searchParams.set("apiid", "health.googleapis.com");
  if (projectId !== null) url.searchParams.set("project", projectId);
  return url.href;
};

const DOWNLOAD_TIMEOUT_MS = 20 * 60_000;
const POLL_MS = 1000;
const SYNC_DAYS = 30;

export interface SetupDeps {
  connector: Pick<
    HealthConnector,
    "getConnectionStatus" | "hasAiConsent" | "sync"
  >;
  /** The client from the environment or the last sign-in. */
  savedClient(): Promise<GoogleClient | null>;
  downloads: Downloads;
  openBrowser(url: string): Promise<void>;
  signIn(client: GoogleClient): Promise<number>;
  grantConsent(): Promise<number>;
  installMcp(): Promise<number>;
  wait(ms: number): Promise<unknown>;
  /** The folder the user typed the command in. */
  folder: string;
}

export const setupDefaults = {
  downloads: openDownloads(join(homedir(), "Downloads")),
  wait: sleep,
};

/** Every step that is already done is skipped, so it can be run again. */
export async function runSetup(
  args: readonly string[],
  io: CliIo,
  deps: SetupDeps,
): Promise<number> {
  const [flag, path, ...rest] = args;
  const valid =
    args.length === 0 ||
    (flag === "--client-file" && path !== undefined && rest.length === 0);
  if (!valid) {
    io.err("Usage: npm run setup [-- --client-file <path>]");
    return 1;
  }
  if (!io.interactive) {
    io.err("Setup needs an interactive terminal.");
    return 1;
  }
  const given =
    path === undefined ? null : readClientFile(resolve(deps.folder, path));

  io.out("Step 1 of 3: Google Health");
  if (!(await connectGoogle(io, deps, given))) {
    io.err("\nSetup is not finished. To continue, run: npm run setup");
    return 1;
  }

  io.out("\nStep 2 of 3: AI access to your health data");
  const consented =
    deps.connector.hasAiConsent() || (await deps.grantConsent()) === 0;
  if (consented) io.out("AI access is on.");

  io.out("\nStep 3 of 3: Connect Claude");
  if ((await deps.installMcp()) !== 0) {
    io.err("\nNo AI app is fully connected. To try again, run: npm run setup");
    return 1;
  }
  io.out(
    consented
      ? '\nSetup is done. Ask Claude: "How many steps did I average this month?"'
      : "\nClaude is connected, but cannot read your health data. To allow it: npm run cli -- consent ai grant",
  );
  return 0;
}

async function connectGoogle(
  io: CliIo,
  deps: SetupDeps,
  given: ClientFile | null,
): Promise<boolean> {
  const status = await deps.connector.getConnectionStatus();
  if (status.googleConnected && given === null) {
    if ((await syncAndReport(io, deps)) !== "reauth_required") return true;
    io.out("The Google sign-in has expired, so please sign in again.\n");
  }

  const saved = given === null ? await deps.savedClient() : null;
  let client = saved;
  if (client === null) {
    const file = given ?? (await getClientFile(io, deps));
    if (file === null) return false;
    if (!(await enableApi(io, deps, file))) return false;
    client = file.client;
  }
  if ((await deps.signIn(client)) !== 0) return false;
  await syncAndReport(io, deps);
  return true;
}

async function getClientFile(
  io: CliIo,
  deps: SetupDeps,
): Promise<ClientFile | null> {
  const earlier = deps.downloads.newest();
  if (earlier !== null) {
    io.out(
      `Found a Google client in ${earlier.path}\nIts project: ${earlier.projectId ?? "not named"}`,
    );
    const answer = await io.ask("Type yes to use it, or no to create one: ");
    if (answer.trim() === "yes") return earlier;
  }

  const known = deps.downloads.versions();
  io.out(`
First, sign in to the Google Health app on your phone with your personal Google
account. Then create your own Google client, which only that account can use:

  1. Your browser opens a Google Cloud page. Use the same Google account.
  2. Choose to create a new project, and check that the type is Desktop app.
  3. Accept the terms and click Continue.
  4. Click Download JSON and keep it in your Downloads folder.
`);
  await open(io, deps, PERSONAL_CLIENT_URL);
  io.out(
    "\nWaiting for the download. Setup continues by itself. Press Ctrl+C to stop.",
  );
  for (let waited = 0; waited < DOWNLOAD_TIMEOUT_MS; waited += POLL_MS) {
    const file = deps.downloads.newest(known);
    if (file !== null) {
      io.out(`Found ${file.path}`);
      return file;
    }
    await deps.wait(POLL_MS);
  }
  io.err(
    "No Desktop app client file arrived in Downloads. If you saved it elsewhere, run: npm run setup -- --client-file <path>",
  );
  return null;
}

async function enableApi(
  io: CliIo,
  deps: SetupDeps,
  { projectId }: ClientFile,
): Promise<boolean> {
  io.out(
    `\nNext, turn on the Google Health API for ${projectId ?? "the same project"}. Confirm it on the page that opens.`,
  );
  await open(io, deps, enableApiUrl(projectId));
  const answer = await io.ask("Type yes when the API is enabled: ");
  io.out("");
  return answer.trim() === "yes";
}

async function open(io: CliIo, deps: SetupDeps, url: string): Promise<void> {
  io.out(`If your browser does not open, visit:\n${url}`);
  // The address is on screen, so a browser that fails to open is fine.
  await deps.openBrowser(url).catch(() => {});
}

/** Reports how much arrived, without printing any health values. */
async function syncAndReport(
  io: CliIo,
  deps: SetupDeps,
): Promise<"reauth_required" | "reported"> {
  io.out(`Fetching your last ${SYNC_DAYS} days...`);
  const { steps, activeMinutes, sleep } = await deps.connector.sync(SYNC_DAYS);
  const results = [
    ["Steps", steps],
    ["Active minutes", activeMinutes],
    ["Sleep", sleep],
  ] as const;
  if (results.some(([, r]) => !r.ok && r.error === "reauth_required")) {
    return "reauth_required";
  }
  for (const [title, result] of results) {
    if (result.ok) {
      const days = result.value.days.filter(
        // Today counts only once it has a value.
        (day) =>
          day.status === "recorded" ||
          (day.status === "in_progress" && ("steps" in day || "light" in day)),
      );
      io.out(`  ${title}: ${days.length} days with data`);
    } else {
      const { message, nextStep } = explainHealthError(result.error);
      io.err(`  ${title}: ${message} ${nextStep}`);
    }
  }
  return "reported";
}
