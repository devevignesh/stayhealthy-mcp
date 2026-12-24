import { describe, expect, it } from "vitest";
import type { SignInError } from "../health-connector/index.js";
import { type AuthDeps, runAuth, signInMessages } from "./auth.js";
import type { CliIo } from "./io.js";

const GRANT = {
  refreshToken: "refresh-secret",
  scopes: [
    "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly",
    "https://www.googleapis.com/auth/googlehealth.sleep.readonly",
    "https://www.googleapis.com/auth/googlehealth.settings.readonly",
  ],
  obtainedAt: "2026-12-24T06:00:00.000Z",
};
const CLIENT = { clientId: "id", clientSecret: "client-secret" };

function setup(
  options: {
    answer?: string;
    keychainFails?: "read" | "write";
    interactive?: boolean;
    client?: typeof CLIENT | null;
    result?: Awaited<ReturnType<AuthDeps["signIn"]>>;
  } = {},
) {
  const lines: string[] = [];
  const saved: unknown[] = [];
  let signIns = 0;
  const io: CliIo = {
    interactive: options.interactive ?? true,
    out: (text) => lines.push(text),
    err: (text) => lines.push(text),
    ask: async () => options.answer ?? "yes",
  };
  const deps: AuthDeps = {
    store: {
      clientForSignIn: async () => {
        if (options.keychainFails === "read") throw new Error("locked");
        return options.client === undefined ? CLIENT : options.client;
      },
      load: async () => null,
      save: async (connection) => {
        if (options.keychainFails === "write") throw new Error("locked");
        saved.push(connection);
      },
    },
    signIn: async () => {
      signIns += 1;
      return options.result ?? { ok: true, value: GRANT };
    },
  };
  return {
    io,
    deps,
    saved,
    text: () => lines.join("\n"),
    signIns: () => signIns,
  };
}

describe("cli auth google", () => {
  it("shows the disclosure, signs in and saves the client and grant", async () => {
    const t = setup();

    expect(await runAuth(["google"], t.io, t.deps)).toBe(0);
    expect(t.text()).toContain("steps, active minutes, sleep");
    expect(t.text()).toContain("~/.stayhealthy");
    expect(t.saved).toEqual([{ client: CLIENT, grant: GRANT }]);
    expect(t.text()).not.toContain("secret");
  });

  it.each(["", "y", "no"])(
    "does not sign in when the answer is %j",
    async (answer) => {
      const t = setup({ answer });

      expect(await runAuth(["google"], t.io, t.deps)).toBe(1);
      expect(t.signIns()).toBe(0);
      expect(t.saved).toEqual([]);
    },
  );

  it("refuses to run without an interactive terminal", async () => {
    const t = setup({ interactive: false });

    expect(await runAuth(["google"], t.io, t.deps)).toBe(1);
    expect(t.signIns()).toBe(0);
    expect(t.text()).toContain("interactive terminal");
  });

  it("explains how to provide a missing client", async () => {
    const t = setup({ client: null });

    expect(await runAuth(["google"], t.io, t.deps)).toBe(1);
    expect(t.text()).toContain("GOOGLE_CLIENT_ID");
    expect(t.signIns()).toBe(0);
  });

  it("names the features lost to declined scopes", async () => {
    const t = setup({
      result: {
        ok: true,
        value: { ...GRANT, scopes: GRANT.scopes.slice(0, 1) },
      },
    });

    expect(await runAuth(["google"], t.io, t.deps)).toBe(0);
    expect(t.text()).toContain("Not granted: sleep, paired devices");
  });

  it("saves nothing and explains the failure", async () => {
    const t = setup({ result: { ok: false, error: "account_not_linked" } });

    expect(await runAuth(["google"], t.io, t.deps)).toBe(1);
    expect(t.saved).toEqual([]);
    expect(t.text()).toContain(signInMessages.account_not_linked);
  });

  it.each(["read", "write"] as const)(
    "explains a Keychain %s failure",
    async (keychainFails) => {
      const t = setup({ keychainFails });

      expect(await runAuth(["google"], t.io, t.deps)).toBe(1);
      expect(t.text()).toContain("macOS Keychain could not be used");
      expect(t.text()).not.toContain("Connected");
    },
  );

  it("has a distinct message for every failure", () => {
    const messages = Object.values<string>(
      signInMessages satisfies Record<SignInError, string>,
    );
    expect(new Set(messages).size).toBe(messages.length);
  });

  it("rejects other providers", async () => {
    const t = setup();

    expect(await runAuth(["fitbit"], t.io, t.deps)).toBe(1);
    expect(t.text()).toContain("Usage: npm run cli -- auth google");
  });
});
