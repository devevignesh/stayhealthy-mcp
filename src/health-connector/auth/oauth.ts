import { randomBytes } from "node:crypto";
import { CodeChallengeMethod, OAuth2Client } from "google-auth-library";
import { z } from "zod";
import { err, ok, type Result } from "../../shared/result.js";
import { listenForCallback } from "./loopback.js";

const SCOPE_PREFIX = "https://www.googleapis.com/auth/googlehealth.";
export const GOOGLE_SCOPES = [
  `${SCOPE_PREFIX}activity_and_fitness.readonly`,
  `${SCOPE_PREFIX}sleep.readonly`,
  `${SCOPE_PREFIX}settings.readonly`,
] as const;

const IDENTITY_URL = "https://health.googleapis.com/v4/users/me/identity";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const REQUEST_TIMEOUT_MS = 30_000;

export interface GoogleClient {
  clientId: string;
  clientSecret: string;
}

export interface GoogleGrant {
  refreshToken: string;
  /** Health scopes the user actually granted. */
  scopes: string[];
  obtainedAt: string;
}

export type RefreshError =
  "reauth_required" | "client_rejected" | "unavailable" | "invalid_response";

export type SignInError =
  | RefreshError
  | "denied"
  | "timed_out"
  | "sign_in_error"
  | "no_scopes"
  | "account_not_linked"
  | "health_api_rejected";

export interface SignInOptions {
  client: GoogleClient;
  fetch: typeof fetch;
  openBrowser(url: string): Promise<void>;
  now(): Date;
  timeoutMs: number;
}

/** Runs the browser sign-in. The caller must have the user's consent first. */
export async function signInToGoogle(
  options: SignInOptions,
): Promise<Result<GoogleGrant, SignInError>> {
  const state = randomBytes(32).toString("base64url");
  const callback = await listenForCallback(state, options.timeoutMs);
  try {
    const oauth = createClient(
      options.client,
      options.fetch,
      callback.redirectUri,
    );
    const { codeVerifier, codeChallenge } =
      await oauth.generateCodeVerifierAsync();
    if (codeChallenge === undefined) throw new Error("PKCE challenge missing");

    const url = oauth.generateAuthUrl({
      access_type: "offline",
      prompt: "consent",
      scope: [...GOOGLE_SCOPES],
      state,
      code_challenge: codeChallenge,
      code_challenge_method: CodeChallengeMethod.S256,
    });
    // The caller also shows the URL, so a browser that fails to open is fine.
    options.openBrowser(url).catch(() => {});

    const code = await callback.code;
    if (!code.ok) return code;

    const grant = await exchangeCode(oauth, code.value, codeVerifier);
    if (!grant.ok) return grant;

    const access = await refreshAccessToken({
      client: options.client,
      refreshToken: grant.value.refreshToken,
      fetch: options.fetch,
    });
    if (!access.ok) return access;

    const linked = await checkIdentity(access.value, options.fetch);
    if (!linked.ok) return linked;

    return ok({ ...grant.value, obtainedAt: options.now().toISOString() });
  } finally {
    await callback.close();
  }
}

/** Exchanges the long-lived refresh token for a short-lived access token. */
export async function refreshAccessToken(options: {
  client: GoogleClient;
  refreshToken: string;
  fetch: typeof fetch;
}): Promise<Result<string, RefreshError>> {
  const oauth = createClient(options.client, options.fetch);
  oauth.setCredentials({ refresh_token: options.refreshToken });
  try {
    const { token } = await oauth.getAccessToken();
    return token ? ok(token) : err("invalid_response");
  } catch (error) {
    return err(tokenError(error));
  }
}

/** Ends the user's grant. Google may end it for every app in the project. */
export async function revokeGrant(
  refreshToken: string,
  fetchFn: typeof fetch,
): Promise<boolean> {
  try {
    const response = await fetchFn(REVOKE_URL, {
      method: "POST",
      body: new URLSearchParams({ token: refreshToken }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

function createClient(
  client: GoogleClient,
  fetchFn: typeof fetch,
  redirectUri?: string,
): OAuth2Client {
  return new OAuth2Client({
    clientId: client.clientId,
    clientSecret: client.clientSecret,
    ...(redirectUri === undefined ? {} : { redirectUri }),
    // The library's request hooks can log tokens (GOOGLE_SDK_NODE_LOGGING).
    useAuthRequestParameters: false,
    transporterOptions: {
      fetchImplementation: fetchFn,
      timeout: REQUEST_TIMEOUT_MS,
    },
  });
}

async function exchangeCode(
  oauth: OAuth2Client,
  code: string,
  codeVerifier: string,
): Promise<Result<Omit<GoogleGrant, "obtainedAt">, SignInError>> {
  try {
    const { tokens } = await oauth.getToken({ code, codeVerifier });
    if (!tokens.refresh_token) return err("invalid_response");
    const granted = new Set(tokens.scope?.split(" "));
    const scopes = GOOGLE_SCOPES.filter((scope) => granted.has(scope));
    if (scopes.length === 0) return err("no_scopes");
    return ok({ refreshToken: tokens.refresh_token, scopes });
  } catch (error) {
    return err(tokenError(error));
  }
}

const tokenFailure = z.object({
  response: z.object({
    status: z.number(),
    data: z.object({ error: z.string() }).optional().catch(undefined),
  }),
});

/** Keeps only the error code: the raw error can hold tokens and secrets. */
function tokenError(error: unknown): RefreshError {
  const parsed = tokenFailure.safeParse(error);
  if (!parsed.success) return "unavailable";
  const { status, data } = parsed.data.response;
  if (data?.error === "invalid_grant") return "reauth_required";
  return status >= 500 || status === 429 ? "unavailable" : "client_rejected";
}

async function checkIdentity(
  accessToken: string,
  fetchFn: typeof fetch,
): Promise<Result<void, SignInError>> {
  try {
    const response = await fetchFn(IDENTITY_URL, {
      headers: { authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.ok) return ok(undefined);
    if (
      response.status === 400 &&
      (await response.text()).includes("ACCOUNT_NOT_LINKED")
    ) {
      return err("account_not_linked");
    }
    return err(
      response.status >= 500 || response.status === 429
        ? "unavailable"
        : "health_api_rejected",
    );
  } catch {
    return err("unavailable");
  }
}
