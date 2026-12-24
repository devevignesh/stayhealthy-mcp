import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  createTokenStore,
  GOOGLE_SCOPES,
  type GoogleClient,
  type GoogleGrant,
  keychain,
  type SignInError,
  signInToGoogle,
  type TokenStore,
} from "../health-connector/index.js";
import type { Result } from "../shared/result.js";
import type { CliIo } from "./io.js";

const SIGN_IN_TIMEOUT_MS = 5 * 60_000;

const DISCLOSURE = `StayHealthy will ask Google for read-only access to your:
  - steps, active minutes, sleep
  - paired devices and their last sync time

Why: to report your activity and to propose and track walking goals.
Where: health data is stored on this Mac in ~/.stayhealthy. Your Google
sign-in is stored in the macOS Keychain. Nothing is sent to an AI client
until you allow that in a separate step.`;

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
    "Google Health refused the request. Check that the Google Health API is enabled in your Google Cloud project.",
  client_rejected:
    "Google rejected the OAuth client. Check GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.",
  reauth_required: "Google did not accept the new sign-in. Try again.",
  unavailable: "Google could not be reached. Try again later.",
  invalid_response: "Google's reply was missing a token. Try again.",
};

export interface AuthDeps {
  store: TokenStore;
  signIn(
    client: GoogleClient,
    io: CliIo,
  ): Promise<Result<GoogleGrant, SignInError>>;
}

const openInBrowser = async (url: string) => {
  await promisify(execFile)("/usr/bin/open", [url]);
};

const defaultDeps = (): AuthDeps => ({
  store: createTokenStore(keychain, process.env),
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
  deps: AuthDeps = defaultDeps(),
): Promise<number> {
  if (args.length !== 1 || args[0] !== "google") {
    io.err("Usage: npm run cli -- auth google");
    return 1;
  }
  if (!io.interactive) {
    io.err("Sign-in needs an interactive terminal.");
    return 1;
  }
  try {
    return await signIn(io, deps);
  } catch (error) {
    if (!(error instanceof KeychainError)) throw error;
    io.err(
      "The macOS Keychain could not be used. Unlock it, allow access, then try again.",
    );
    return 1;
  }
}

class KeychainError extends Error {}

const usingKeychain = <T>(operation: Promise<T>): Promise<T> =>
  operation.catch(() => {
    throw new KeychainError();
  });

async function signIn(io: CliIo, deps: AuthDeps): Promise<number> {
  const client = await usingKeychain(deps.store.clientForSignIn());
  if (client === null) {
    io.err(
      "No Google OAuth client found. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET for the first sign-in.",
    );
    return 1;
  }

  io.out(DISCLOSURE);
  if ((await io.ask("\nType yes to continue: ")).trim() !== "yes") {
    io.err("Sign-in cancelled.");
    return 1;
  }

  const result = await deps.signIn(client, io);
  if (!result.ok) {
    io.err(signInMessages[result.error]);
    return 1;
  }
  await usingKeychain(deps.store.save({ client, grant: result.value }));

  io.out("Connected to Google Health.");
  const missing = GOOGLE_SCOPES.filter(
    (scope) => !result.value.scopes.includes(scope),
  );
  if (missing.length > 0) {
    io.out(
      `Not granted: ${missing.map((s) => SCOPE_FEATURES[s]).join(", ")}. Run this command again to add them.`,
    );
  }
  return 0;
}
