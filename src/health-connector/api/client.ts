import { setTimeout as delay } from "node:timers/promises";
import type { z } from "zod";
import { err, ok, type Result } from "../../shared/result.js";
import { type GOOGLE_SCOPES, refreshAccessToken } from "../auth/oauth.js";
import type { GoogleConnection, TokenStore } from "../auth/token-store.js";

export type HealthError =
  | "not_connected"
  | "account_not_linked"
  | "reauth_required"
  | "scope_missing"
  | "rate_limited"
  | "unavailable"
  | "invalid_response";

const BASE_URL = "https://health.googleapis.com/v4/users/me/";
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 4;
const FIRST_BACKOFF_MS = 500;
const RETRYABLE = new Set([429, 503, 504]);
/** Google's access tokens last an hour. */
const ACCESS_TOKEN_REUSE_MS = 50 * 60_000;

export interface HealthClientDeps {
  store: Pick<TokenStore, "load">;
  fetch: typeof fetch;
  now(): Date;
  sleep(ms: number): Promise<unknown>;
  random(): number;
}

export const systemDeps = {
  fetch,
  now: () => new Date(),
  sleep: (ms: number) => delay(ms),
  random: Math.random,
};

export interface HealthRequest<T> {
  path: string;
  query?: Record<string, string>;
  /** Sent as a POST. Only used for reads, so it is safe to retry. */
  body?: unknown;
  scope: (typeof GOOGLE_SCOPES)[number];
  schema: z.ZodType<T>;
}

export interface HealthClient {
  request<T>(request: HealthRequest<T>): Promise<Result<T, HealthError>>;
}

export function createHealthClient(deps: HealthClientDeps): HealthClient {
  let cached:
    | { refreshToken: string; accessToken: string; reuseUntil: number }
    | undefined;

  async function accessToken({
    client,
    grant,
  }: GoogleConnection): Promise<Result<string, HealthError>> {
    if (
      cached?.refreshToken === grant.refreshToken &&
      deps.now().getTime() < cached.reuseUntil
    ) {
      return ok(cached.accessToken);
    }
    const fresh = await refreshAccessToken({
      client,
      refreshToken: grant.refreshToken,
      fetch: deps.fetch,
    });
    if (!fresh.ok) {
      return err(
        fresh.error === "client_rejected" ? "reauth_required" : fresh.error,
      );
    }
    cached = {
      refreshToken: grant.refreshToken,
      accessToken: fresh.value,
      reuseUntil: deps.now().getTime() + ACCESS_TOKEN_REUSE_MS,
    };
    return fresh;
  }

  async function send(
    url: URL,
    token: string,
    requestBody: unknown,
  ): Promise<Response> {
    for (let retry = 0; ; retry++) {
      const response = await deps.fetch(url, {
        headers: {
          authorization: `Bearer ${token}`,
          ...(requestBody ? { "content-type": "application/json" } : {}),
        },
        ...(requestBody
          ? { method: "POST", body: JSON.stringify(requestBody) }
          : {}),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!RETRYABLE.has(response.status) || retry === MAX_RETRIES) {
        return response;
      }
      await response.body?.cancel();
      const backoff = FIRST_BACKOFF_MS * 2 ** retry;
      await deps.sleep(backoff * (0.5 + deps.random() / 2));
    }
  }

  async function requestAs<T>(
    connection: GoogleConnection,
    { path, query, body: requestBody, schema }: HealthRequest<T>,
  ): Promise<Result<T, HealthError>> {
    const token = await accessToken(connection);
    if (!token.ok) return token;

    const url = new URL(path, BASE_URL);
    url.search = new URLSearchParams(query).toString();
    let status: number;
    let body: string;
    try {
      const response = await send(url, token.value, requestBody);
      status = response.status;
      body = await response.text();
    } catch {
      return err("unavailable");
    }
    if (status === 401) cached = undefined;
    if (status < 200 || status > 299) return err(failure(status, body));

    const parsed = schema.safeParse(parseJson(body));
    return parsed.success ? ok(parsed.data) : err("invalid_response");
  }

  return {
    async request(request) {
      // Read every time, so a new sign-in or disconnect applies at once.
      const connection = await deps.store.load();
      if (connection === null) return err("not_connected");
      const { scopes, refreshToken } = connection.grant;
      if (!scopes.includes(request.scope)) return err("scope_missing");

      const result = await requestAs(connection, request);
      // Otherwise a running sync could store or return data after a disconnect.
      const current = await deps.store.load();
      return current?.grant.refreshToken === refreshToken
        ? result
        : err("not_connected");
    },
  };
}

/** Only the code leaves this function: the body may hold personal data. */
function failure(status: number, body: string): HealthError {
  if (status === 401) return "reauth_required";
  if (status === 429) return "rate_limited";
  if (status === 400 && body.includes("ACCOUNT_NOT_LINKED")) {
    return "account_not_linked";
  }
  if (status === 403 && body.includes("ACCESS_TOKEN_SCOPE_INSUFFICIENT")) {
    return "scope_missing";
  }
  return "unavailable";
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}
