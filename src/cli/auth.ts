import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { dataDirectory, openDatabase } from "../db/connection.js";
import {
  createConsentLog,
  createTokenStore,
  GOOGLE_DISCLOSURE,
  GOOGLE_SCOPES,
  type GoogleClient,
  type GoogleGrant,
  type SignInError,
  signInToGoogle,
  type TokenStore,
} from "../health-connector/index.js";
import type { Result } from "../shared/result.js";
import { keychain } from "../shared/secrets.js";
import type { CliIo } from "./io.js";

const SIGN_IN_TIMEOUT_MS = 5 * 60_000;

const SCOPE_FEATURES: Record<(typeof GOOGLE_SCOPES)[number], string> = {
  [GOOGLE_SCOPES[0]]: "steps and active minutes",
  [GOOGLE_SCOPES[1]]: "sleep",
  [GOOGLE_SCOPES[2]]: "paired devices",
};

export const signInMessages: Record<SignInError, string> = {
  denied: "Sign-in was cancelled or denied. Nothing was saved.",
  timed_out: "No response from the browser within 5 minutes. Try again.",
  sign_in_error:
    "Google reported a sign-in error. Check the OAuth client and consent screen settings.",
  no_scopes: "No health access was granted. Try again and tick the boxes.",
  account_not_linked:
    "This Google account is not linked to Google Health. Sign in to the Google Health app with it, then try again.",
  health_api_rejected:
    "Google Health refused the request. Check that the Google Health API is enabled in your Google Cloud project. After you enable it, wait a few minutes before you try again.",
  client_rejected:
    "Google rejected the OAuth client. Check that it still exists in your Google Cloud project. To use another one, run: npm run setup -- --client-file <path>",
  reauth_required: "Google did not accept the new sign-in. Try again.",
  unavailable: "Google could not be reached. Try again later.",
  invalid_response: "Google's reply was missing a token. Try again.",
};

export interface AuthDeps {
  store: Pick<TokenStore, "clientForSignIn" | "save">;
  recordDisclosureAccepted(): void;
  signIn(
    client: GoogleClient,
    io: CliIo,
  ): Promise<Result<GoogleGrant, SignInError>>;
}

export const openInBrowser = async (url: string) => {
  await promisify(execFile)("/usr/bin/open", [url]);
};

export const authDefaults = (): AuthDeps => ({
  store: createTokenStore(keychain, process.env),
  recordDisclosureAccepted() {
    const db = openDatabase(dataDirectory(process.env));
    createConsentLog(db, () => new Date()).acceptGoogleDisclosure();
    db.$client.close();
  },
  signIn: (client, io) =>
    signInToGoogle({
      client,
      fetch,
      openBrowser: (url) => {
        io.out(`Opening your browser. If it does not open, visit:\n${url}`);
        return openInBrowser(url);
      },
      now: () => new Date(),
      timeoutMs: SIGN_IN_TIMEOUT_MS,
    }),
});

export async function runAuth(
  args: readonly string[],
  io: CliIo,
  deps: AuthDeps = authDefaults(),
): Promise<number> {
  if (args.length !== 1 || args[0] !== "google") {
    io.err("Usage: npm run cli -- auth google");
    return 1;
  }
  if (!io.interactive) {
    io.err("Sign-in needs an interactive terminal.");
    return 1;
  }
  return signIn(io, deps);
}

async function signIn(io: CliIo, deps: AuthDeps): Promise<number> {
  const client = await deps.store.clientForSignIn();
  if (client === null) {
    io.err(
      "No Google OAuth client found. For guided setup, run: npm run setup\nIf you already have a client, set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET instead.",
    );
    return 1;
  }

  io.out(GOOGLE_DISCLOSURE.text);
  if ((await io.ask("\nType yes to continue: ")).trim() !== "yes") {
    io.err("Sign-in cancelled.");
    return 1;
  }

  deps.recordDisclosureAccepted();

  const result = await deps.signIn(client, io);
  if (!result.ok) {
    io.err(signInMessages[result.error]);
    return 1;
  }
  await deps.store.save({ client, grant: result.value });

  io.out("Connected to Google Health.");
  const missing = GOOGLE_SCOPES.filter(
    (scope) => !result.value.scopes.includes(scope),
  );
  if (missing.length > 0) {
    io.out(
      `Not granted: ${missing.map((s) => SCOPE_FEATURES[s]).join(", ")}. To add them, run: npm run cli -- auth google`,
    );
  }
  return 0;
}
