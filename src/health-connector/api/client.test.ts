import { describe, expect, it } from "vitest";
import { z } from "zod";
import { err } from "../../shared/result.js";
import { GOOGLE_SCOPES } from "../auth/oauth.js";
import { createHealthClient } from "./client.js";

const SCOPE = GOOGLE_SCOPES[2];
const REQUEST = {
  path: "pairedDevices",
  query: { pageSize: "100" },
  scope: SCOPE,
  schema: z.object({ value: z.number() }),
};
const json = (body: unknown, status = 200) => Response.json(body, { status });

function setup(
  replies: (Response | Error)[],
  options: {
    scopes?: string[];
    connected?: boolean;
    tokenReply?: Response;
    onRequest?: (init?: RequestInit) => void;
  } = {},
) {
  const requests: { url: string; authorization: string | null }[] = [];
  const sleeps: number[] = [];
  let refreshes = 0;
  let nowMs = Date.parse("2026-12-24T10:00:00Z");
  const connection = {
    client: { clientId: "id", clientSecret: "client-secret" },
    grant: {
      refreshToken: "refresh-secret",
      scopes: options.scopes ?? [...GOOGLE_SCOPES],
      obtainedAt: "2026-12-24T06:00:00.000Z",
    },
  };
  const client = createHealthClient({
    store: {
      load: async () =>
        options.connected === false ? null : { ...connection },
    },
    fetch: async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("oauth2.googleapis.com")) {
        refreshes += 1;
        return (
          options.tokenReply ??
          json({ access_token: `access-${refreshes}`, expires_in: 3599 })
        );
      }
      options.onRequest?.(init);
      const headers = new Headers(init?.headers);
      requests.push({ url, authorization: headers.get("authorization") });
      const reply = replies.shift();
      if (reply === undefined) throw new Error("unexpected request");
      if (reply instanceof Error) throw reply;
      return reply;
    },
    now: () => new Date(nowMs),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    random: () => 1,
  });
  return {
    client,
    connection,
    requests,
    sleeps,
    refreshes: () => refreshes,
    advance: (ms: number) => {
      nowMs += ms;
    },
  };
}

describe("health client", () => {
  it.each([
    ["a reply", json({ value: 1 })],
    ["a network failure", new Error("timed out")],
  ])("reports %s after a disconnect as not connected", async (_, reply) => {
    const options = {
      connected: true,
      onRequest: () => {
        options.connected = false;
      },
    };
    const { client } = setup([reply], options);

    expect(await client.request(REQUEST)).toEqual(err("not_connected"));
  });

  it("drops a reply for an account that was replaced meanwhile", async () => {
    const options: Parameters<typeof setup>[1] = {};
    const { client, connection } = setup([json({ value: 1 })], options);
    options.onRequest = () => {
      connection.grant = { ...connection.grant, refreshToken: "other" };
    };

    expect(await client.request(REQUEST)).toEqual(err("not_connected"));
  });

  it("sends an authorized request and validates the reply", async () => {
    const t = setup([json({ value: 7 })]);

    expect(await t.client.request(REQUEST)).toEqual({
      ok: true,
      value: { value: 7 },
    });
    expect(t.requests).toEqual([
      {
        url: "https://health.googleapis.com/v4/users/me/pairedDevices?pageSize=100",
        authorization: "Bearer access-1",
      },
    ]);
  });

  it("sends a body as a JSON POST", async () => {
    let sent: RequestInit | undefined;
    const t = setup([json({ value: 1 })], {
      onRequest: (init) => (sent = init),
    });
    await t.client.request({ ...REQUEST, body: { range: 1 } });

    expect(sent?.method).toBe("POST");
    expect(sent?.body).toBe('{"range":1}');
    expect(new Headers(sent?.headers).get("content-type")).toBe(
      "application/json",
    );
  });

  it("reuses the access token until it is about to expire", async () => {
    const t = setup([1, 2, 3].map((value) => json({ value })));
    await t.client.request(REQUEST);
    t.advance(49 * 60_000);
    await t.client.request(REQUEST);
    expect(t.refreshes()).toBe(1);
    t.advance(2 * 60_000);
    await t.client.request(REQUEST);
    expect(t.refreshes()).toBe(2);
  });

  it("uses a new sign-in at once", async () => {
    const t = setup([json({ value: 1 }), json({ value: 2 })]);
    await t.client.request(REQUEST);
    t.connection.grant.refreshToken = "refresh-new";
    await t.client.request(REQUEST);
    expect(t.requests[1]?.authorization).toBe("Bearer access-2");
  });

  it.each([429, 503, 504])("retries %i with growing waits", async (status) => {
    const t = setup([json({}, status), json({}, status), json({ value: 1 })]);

    expect(await t.client.request(REQUEST)).toMatchObject({ ok: true });
    expect(t.sleeps).toEqual([500, 1000]);
  });

  it.each([
    [429, "rate_limited"],
    [503, "unavailable"],
  ])("gives up on %i after 4 retries", async (status, error) => {
    const t = setup(Array.from({ length: 6 }, () => json({}, status)));

    expect(await t.client.request(REQUEST)).toEqual({ ok: false, error });
    expect(t.requests).toHaveLength(5);
  });

  it.each([
    ["an unlinked account", 400, "ACCOUNT_NOT_LINKED", "account_not_linked"],
    ["a rejected token", 401, "UNAUTHENTICATED", "reauth_required"],
    [
      "a missing scope",
      403,
      "ACCESS_TOKEN_SCOPE_INSUFFICIENT",
      "scope_missing",
    ],
    ["another refusal", 403, "SERVICE_DISABLED", "unavailable"],
    ["a server error", 500, "INTERNAL", "unavailable"],
  ])("maps %s without retrying", async (_, status, reason, error) => {
    const t = setup([json({ error: { details: [{ reason }] } }, status)]);

    expect(await t.client.request(REQUEST)).toEqual({ ok: false, error });
    expect(t.requests).toHaveLength(1);
  });

  it("gets a new access token after a rejected one", async () => {
    const t = setup([json({}, 401), json({ value: 1 })]);
    await t.client.request(REQUEST);
    expect(await t.client.request(REQUEST)).toMatchObject({ ok: true });
    expect(t.refreshes()).toBe(2);
  });

  it.each([
    ["the wrong shape", json({ value: "secret" })],
    ["not JSON", new Response("<html>")],
  ])("rejects a reply that is %s", async (_, reply) => {
    expect(await setup([reply]).client.request(REQUEST)).toEqual({
      ok: false,
      error: "invalid_response",
    });
  });

  it("reports a network failure", async () => {
    const t = setup([new Error("ECONNRESET")]);
    expect(await t.client.request(REQUEST)).toEqual({
      ok: false,
      error: "unavailable",
    });
  });

  it("makes no request when not connected or not permitted", async () => {
    const disconnected = setup([], { connected: false });
    expect(await disconnected.client.request(REQUEST)).toEqual({
      ok: false,
      error: "not_connected",
    });
    const declined = setup([], { scopes: [GOOGLE_SCOPES[0]] });
    expect(await declined.client.request(REQUEST)).toEqual({
      ok: false,
      error: "scope_missing",
    });
    expect(disconnected.refreshes() + declined.refreshes()).toBe(0);
  });

  it("asks for a new sign-in when the refresh token has expired", async () => {
    const t = setup([], {
      tokenReply: json({ error: "invalid_grant" }, 400),
    });
    expect(await t.client.request(REQUEST)).toEqual({
      ok: false,
      error: "reauth_required",
    });
  });
});
