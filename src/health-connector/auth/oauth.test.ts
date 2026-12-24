import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { connect } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { GOOGLE_SCOPES, refreshAccessToken, signInToGoogle } from "./oauth.js";

const CLIENT = { clientId: "client-id", clientSecret: "client-secret" };
const NOW = new Date("2026-12-24T06:00:00.000Z");

interface FakeGoogleOptions {
  scope?: string;
  token?: { status: number; body: unknown };
  identity?: { status: number; body: unknown };
}

/** Stands in for Google's token and identity endpoints. */
function fakeGoogle(options: FakeGoogleOptions = {}) {
  const requests: { url: string; body: URLSearchParams; headers: Headers }[] =
    [];
  const token = options.token ?? {
    status: 200,
    body: {
      access_token: "access-1",
      refresh_token: "refresh-1",
      expires_in: 3599,
      token_type: "Bearer",
      scope: options.scope ?? GOOGLE_SCOPES.join(" "),
    },
  };
  const identity = options.identity ?? {
    status: 200,
    body: { name: "users/me/identity", healthUserId: "1" },
  };
  const fetchFn: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    requests.push({
      url: request.url,
      body: new URLSearchParams(await request.text()),
      headers: request.headers,
    });
    if (request.url === "https://oauth2.googleapis.com/token") {
      return Response.json(token.body, { status: token.status });
    }
    if (request.url === "https://health.googleapis.com/v4/users/me/identity") {
      return Response.json(identity.body, { status: identity.status });
    }
    throw new Error(`Unexpected request: ${request.url}`);
  };
  return { fetch: fetchFn, requests };
}

/** Plays the user's browser: reads the sign-in URL and calls back. */
function browser(
  reply: (params: URLSearchParams) => Record<string, string> = (params) => ({
    code: "code-1",
    state: params.get("state") ?? "",
  }),
) {
  const seen: { signInUrl?: URL; redirect?: URL; page?: string } = {};
  const open = async (url: string) => {
    seen.signInUrl = new URL(url);
    const params = seen.signInUrl.searchParams;
    seen.redirect = new URL(params.get("redirect_uri") ?? "");
    const callback = new URL(seen.redirect);
    callback.search = new URLSearchParams(reply(params)).toString();
    seen.page = await (await fetch(callback)).text();
  };
  return { seen, open };
}

function signIn(
  google: ReturnType<typeof fakeGoogle>,
  open: (url: string) => Promise<void>,
  timeoutMs = 2_000,
) {
  return signInToGoogle({
    client: CLIENT,
    fetch: google.fetch,
    openBrowser: open,
    now: () => NOW,
    timeoutMs,
  });
}

async function expectClosed(redirect: URL | undefined) {
  await expect(fetch(redirect ?? "")).rejects.toThrow("fetch failed");
}

describe("signInToGoogle", () => {
  it("returns the grant after a completed sign-in and closes the callback", async () => {
    const google = fakeGoogle();
    const { seen, open } = browser();

    expect(await signIn(google, open)).toEqual({
      ok: true,
      value: {
        refreshToken: "refresh-1",
        scopes: [...GOOGLE_SCOPES],
        obtainedAt: "2026-12-24T06:00:00.000Z",
      },
    });
    await vi.waitFor(() =>
      expect(seen.page ?? "").toContain("return to the terminal"),
    );
    await expectClosed(seen.redirect);
  });

  it("asks only for the read-only scopes, with PKCE and state, on 127.0.0.1", async () => {
    const google = fakeGoogle();
    const { seen, open } = browser();
    await signIn(google, open);

    const params = seen.signInUrl?.searchParams;
    expect(params?.get("scope")?.split(" ")).toEqual([
      "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly",
      "https://www.googleapis.com/auth/googlehealth.sleep.readonly",
      "https://www.googleapis.com/auth/googlehealth.settings.readonly",
    ]);
    expect(params?.get("access_type")).toBe("offline");
    expect(params?.get("state")?.length).toBeGreaterThanOrEqual(32);
    expect(params?.has("include_granted_scopes")).toBe(false);
    expect(seen.redirect?.hostname).toBe("127.0.0.1");

    const exchange = google.requests[0]?.body;
    const challenge = createHash("sha256")
      .update(exchange?.get("code_verifier") ?? "")
      .digest("base64url");
    expect(params?.get("code_challenge_method")).toBe("S256");
    expect(params?.get("code_challenge")).toBe(challenge);
    expect(exchange?.get("redirect_uri")).toBe(params?.get("redirect_uri"));
  });

  it("proves the refresh token works before confirming the account", async () => {
    const google = fakeGoogle();
    await signIn(google, browser().open);

    expect(google.requests.map((r) => r.body.get("grant_type"))).toEqual([
      "authorization_code",
      "refresh_token",
      null,
    ]);
    expect(google.requests[2]?.headers.get("authorization")).toBe(
      "Bearer access-1",
    );
  });

  it("records only the scopes the user granted", async () => {
    const google = fakeGoogle({ scope: `openid ${GOOGLE_SCOPES[0]}` });

    const result = await signIn(google, browser().open);

    expect(result).toMatchObject({
      ok: true,
      value: { scopes: [GOOGLE_SCOPES[0]] },
    });
  });

  it("fails when every health scope was declined", async () => {
    const google = fakeGoogle({ scope: "openid" });

    expect(await signIn(google, browser().open)).toEqual({
      ok: false,
      error: "no_scopes",
    });
  });

  it("reports a denied sign-in and closes the callback", async () => {
    const google = fakeGoogle();
    const { seen, open } = browser((params) => ({
      error: "access_denied",
      state: params.get("state") ?? "",
    }));

    expect(await signIn(google, open)).toEqual({ ok: false, error: "denied" });
    expect(google.requests).toEqual([]);
    await expectClosed(seen.redirect);
  });

  it("ignores callbacks with the wrong state, then times out and closes", async () => {
    const google = fakeGoogle();
    const { seen, open } = browser(() => ({ code: "evil", state: "wrong" }));

    expect(await signIn(google, open, 100)).toEqual({
      ok: false,
      error: "timed_out",
    });
    expect(google.requests).toEqual([]);
    await expectClosed(seen.redirect);
  });

  it("survives a malformed request while waiting", async () => {
    const google = fakeGoogle();
    const { open } = browser();

    const result = await signIn(google, async (url) => {
      const redirect = new URL(url).searchParams.get("redirect_uri") ?? "";
      const reply = await new Promise<string>((resolve, reject) => {
        const socket = connect(Number(new URL(redirect).port), "127.0.0.1");
        socket.once("data", (data) => {
          socket.destroy();
          resolve(data.toString());
        });
        socket.once("error", reject);
        socket.write("GET // HTTP/1.1\r\nHost: x\r\n\r\n");
      });
      expect(reply).toContain("400 Bad Request");
      await open(url);
    });

    expect(result.ok).toBe(true);
  });

  it("does not call other sign-in errors a denial", async () => {
    const google = fakeGoogle();
    const { open } = browser((params) => ({
      error: "invalid_scope",
      state: params.get("state") ?? "",
    }));

    expect(await signIn(google, open)).toEqual({
      ok: false,
      error: "sign_in_error",
    });
  });

  it("ignores a callback with an empty code", async () => {
    const google = fakeGoogle();
    const { open } = browser((params) => ({
      code: "",
      state: params.get("state") ?? "",
    }));

    expect(await signIn(google, open, 100)).toEqual({
      ok: false,
      error: "timed_out",
    });
  });

  it("still waits for the callback when the browser fails to open", async () => {
    const google = fakeGoogle();

    const result = await signIn(
      google,
      async () => {
        throw new Error("no browser");
      },
      50,
    );

    expect(result).toEqual({ ok: false, error: "timed_out" });
  });

  it("reports an account that is not linked to Google Health", async () => {
    const google = fakeGoogle({
      identity: {
        status: 400,
        body: {
          error: {
            code: 400,
            status: "FAILED_PRECONDITION",
            details: [{ reason: "ACCOUNT_NOT_LINKED" }],
          },
        },
      },
    });

    expect(await signIn(google, browser().open)).toEqual({
      ok: false,
      error: "account_not_linked",
    });
  });

  it.each([
    [403, "health_api_rejected"],
    [503, "unavailable"],
  ])("maps identity status %i to %s", async (status, error) => {
    const google = fakeGoogle({
      identity: { status, body: { message: "not ACCOUNT_NOT_LINKED" } },
    });

    expect(await signIn(google, browser().open)).toEqual({ ok: false, error });
  });

  it("reports a rejected client", async () => {
    const google = fakeGoogle({
      token: { status: 401, body: { error: "invalid_client" } },
    });

    expect(await signIn(google, browser().open)).toEqual({
      ok: false,
      error: "client_rejected",
    });
  });
});

describe("refreshAccessToken", () => {
  it("returns a new access token", async () => {
    const google = fakeGoogle();

    const result = await refreshAccessToken({
      client: CLIENT,
      refreshToken: "refresh-1",
      fetch: google.fetch,
    });

    expect(result).toEqual({ ok: true, value: "access-1" });
    expect(google.requests[0]?.body.get("refresh_token")).toBe("refresh-1");
  });

  it("asks for a new sign-in when the refresh token expired or was revoked", async () => {
    const google = fakeGoogle({
      token: { status: 400, body: { error: "invalid_grant" } },
    });

    const result = await refreshAccessToken({
      client: CLIENT,
      refreshToken: "old",
      fetch: google.fetch,
    });

    expect(result).toEqual({ ok: false, error: "reauth_required" });
  });

  // The library reads this variable at startup, so it needs its own process.
  it("never logs tokens, even with Google's debug logging on", () => {
    const moduleUrl = new URL("./oauth.ts", import.meta.url).href;
    const script = `
      const { refreshAccessToken } = await import(${JSON.stringify(moduleUrl)});
      const result = await refreshAccessToken({
        client: { clientId: "id", clientSecret: "client-secret" },
        refreshToken: "refresh-1",
        fetch: async () => Response.json({ access_token: "access-1", expires_in: 3599 }),
      });
      console.log("ok:" + result.ok);
    `;

    const { stdout, stderr } = spawnSync(
      process.execPath,
      ["--import", "tsx", "--input-type=module", "--eval", script],
      {
        encoding: "utf8",
        env: { ...process.env, GOOGLE_SDK_NODE_LOGGING: "*" },
      },
    );

    expect(stdout).toContain("ok:true");
    expect(stdout + stderr).not.toMatch(/refresh-1|access-1|client-secret/);
  });
});
