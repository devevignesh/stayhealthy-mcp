import { type AdviceBase, openAdviceBase } from "../advice-kb/index.js";
import {
  type AppDatabase,
  dataDirectory,
  openDatabase,
} from "../db/connection.js";
import { openGoalEngine, saveProfile } from "../goal-engine/index.js";
import {
  createConsentLog,
  createTokenStore,
  disconnectGoogle,
  openHealthConnector,
} from "../health-connector/index.js";
import { keychain } from "../shared/secrets.js";
import { SetupError } from "../shared/setup-error.js";
import { runAdvice } from "./advice.js";
import { authDefaults, openInBrowser, runAuth } from "./auth.js";
import { runConsent } from "./consent.js";
import { runData } from "./data.js";
import { runDevices } from "./devices.js";
import { runDisconnect } from "./disconnect.js";
import { runGoals } from "./goals.js";
import { askOn, type CliIo } from "./io.js";
import { runMcp } from "./mcp.js";
import { runProfile } from "./profile.js";
import { runSetup, setupDefaults } from "./setup.js";
import { runSource } from "./source.js";
import { runSync } from "./sync.js";

const USAGE = `Usage: npm run cli -- <command>

Commands:
  setup [--client-file <path>]     Connect Google Health and Claude, step by step
  auth google                      Sign in to Google Health
  consent ai grant|revoke|status   Control whether an AI client can read your data
  devices                          List paired devices and their last sync
  sync [--days 30]                 Fetch your daily data from Google Health
  source add file <path>           Add advice from a file you choose
  source list                      List your advice sources
  source sync [name]               Read your sources' files again
  source disable|enable <name>     Leave a source out of search, or bring it back
  source ai-access <name> on|off   Choose whether AI clients can read a source
  source remove <name>             Delete a source and all its text
  advice search [words]            Search your advice sources
  advice hide|unhide <advice-id>   Leave one item out of search, or bring it back
  profile set                      Save the answers walking goals need
  goals list                       List walking goals and proposals
  goals review [goal-id]           Check a proposal, then approve or reject it
  goals cancel                     End the active goal
  disconnect google [--revoke]     Remove the sign-in and synced health data
  data delete-all                  Delete everything StayHealthy stored on this Mac
  mcp install                      Add StayHealthy to Claude Desktop and Claude Code
  mcp config                       Print the settings for another AI app

Options:
  -h, --help                       Show this help`;

async function withDatabase(
  use: (db: AppDatabase) => Promise<number>,
): Promise<number> {
  const db = openDatabase(dataDirectory(process.env));
  try {
    return await use(db);
  } finally {
    db.$client.close();
  }
}

const openGoals = (db: AppDatabase, advice: AdviceBase) =>
  openGoalEngine({
    db,
    advice,
    connector: openHealthConnector(db, process.env),
    now: () => new Date(),
  });

/** npm runs commands in the project folder and keeps the user's folder here. */
const startFolder = (env: NodeJS.ProcessEnv) => env.INIT_CWD ?? process.cwd();

/** Runs one command and returns the process exit code. */
export async function run(argv: readonly string[], io: CliIo): Promise<number> {
  try {
    return await dispatch(argv, io);
  } catch (error) {
    if (!(error instanceof SetupError)) throw error;
    io.err(error.message);
    return 1;
  }
}

async function dispatch(argv: readonly string[], io: CliIo): Promise<number> {
  const [command, ...args] = argv;
  if (command === "--help" || command === "-h") {
    io.out(USAGE);
    return 0;
  }
  if (command === "setup") {
    return withDatabase((db) => {
      const auth = authDefaults();
      return runSetup(args, io, {
        ...setupDefaults,
        connector: openHealthConnector(db, process.env),
        savedClient: () => auth.store.clientForSignIn(),
        openBrowser: openInBrowser,
        signIn: (client) =>
          runAuth(["google"], io, {
            ...auth,
            store: { ...auth.store, clientForSignIn: async () => client },
          }),
        grantConsent: () =>
          runConsent(
            ["ai", "grant"],
            io,
            createConsentLog(db, () => new Date()),
          ),
        installMcp: () => runMcp(["install"], io, process.env),
        folder: startFolder(process.env),
      });
    });
  }
  if (command === "auth") return runAuth(args, io);
  if (command === "consent") {
    return withDatabase((db) =>
      runConsent(
        args,
        io,
        createConsentLog(db, () => new Date()),
      ),
    );
  }
  if (command === "devices") {
    return withDatabase((db) =>
      runDevices(args, io, openHealthConnector(db, process.env)),
    );
  }
  if (command === "sync") {
    return withDatabase((db) =>
      runSync(args, io, openHealthConnector(db, process.env)),
    );
  }
  if (command === "source") {
    return withDatabase((db) => {
      const advice = openAdviceBase(db, () => new Date());
      return runSource(args, io, {
        advice,
        goals: openGoals(db, advice),
        folder: startFolder(process.env),
      });
    });
  }
  if (command === "advice") {
    return withDatabase((db) =>
      runAdvice(
        args,
        io,
        openAdviceBase(db, () => new Date()),
      ),
    );
  }
  if (command === "profile") {
    const now = new Date();
    return withDatabase((db) =>
      runProfile(args, io, (profile) => saveProfile(db, profile, now), now),
    );
  }
  if (command === "goals") {
    return withDatabase((db) => {
      const advice = openAdviceBase(db, () => new Date());
      return runGoals(args, io, openGoals(db, advice));
    });
  }
  if (command === "data") {
    return runData(args, io, {
      directory: dataDirectory(process.env),
      secrets: keychain,
    });
  }
  if (command === "disconnect") {
    return withDatabase((db) => {
      const store = createTokenStore(keychain, process.env);
      return runDisconnect(args, io, (options) =>
        disconnectGoogle({ db, store, fetch }, options),
      );
    });
  }
  if (command === "mcp") return runMcp(args, io, process.env);
  if (command !== undefined) {
    io.err(`Unknown command: ${command}\n`);
  }
  io.err(USAGE);
  return 1;
}

if (import.meta.main) {
  process.exitCode = await run(process.argv.slice(2), {
    interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    out: (text) => console.log(text),
    err: (text) => console.error(text),
    ask: askOn(process.stdin, process.stdout),
  });
}
