import { describe, expect, it } from "vitest";
import type { SecretStore } from "../../shared/secrets.js";
import { SetupError } from "../../shared/setup-error.js";
import { createTokenStore } from "./token-store.js";

function memorySecrets(): SecretStore & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    get: async (name) => values.get(name) ?? null,
    set: async (name, value) => {
      values.set(name, value);
    },
    delete: async (name) => values.delete(name),
  };
}

const CONNECTION = {
  client: { clientId: "id", clientSecret: "secret" },
  grant: {
    refreshToken: "refresh-1",
    scopes: ["scope-a"],
    obtainedAt: "2026-12-24T06:00:00.000Z",
  },
};
const ENV = {
  GOOGLE_CLIENT_ID: "env-id",
  GOOGLE_CLIENT_SECRET: "env-secret",
};

describe("createTokenStore", () => {
  it("round-trips the connection in a single entry", async () => {
    const secrets = memorySecrets();
    const store = createTokenStore(secrets, {});
    await store.save(CONNECTION);

    expect(await store.load()).toEqual(CONNECTION);
    expect(secrets.values.size).toBe(1);
  });

  it("returns null when nothing is stored", async () => {
    const store = createTokenStore(memorySecrets(), {});

    expect(await store.load()).toBeNull();
    expect(await store.clientForSignIn()).toBeNull();
  });

  it("treats a damaged entry as missing", async () => {
    const secrets = memorySecrets();
    secrets.values.set("google", "{not json");

    expect(await createTokenStore(secrets, {}).load()).toBeNull();
  });

  it("removes the entry, even a damaged one", async () => {
    const secrets = memorySecrets();
    secrets.values.set("google", "{not json");
    const store = createTokenStore(secrets, {});

    expect(await store.remove()).toBe(true);
    expect(secrets.values.size).toBe(0);
    expect(await store.remove()).toBe(false);
  });

  it("reuses the stored client for the next sign-in", async () => {
    const store = createTokenStore(memorySecrets(), {});
    await store.save(CONNECTION);

    expect(await store.clientForSignIn()).toEqual(CONNECTION.client);
  });

  it("signs in with the environment's client but keeps a grant with its own", async () => {
    const store = createTokenStore(memorySecrets(), ENV);
    await store.save(CONNECTION);

    expect(await store.clientForSignIn()).toEqual({
      clientId: "env-id",
      clientSecret: "env-secret",
    });
    expect((await store.load())?.client).toEqual(CONNECTION.client);
  });

  it("ignores a half-set environment", async () => {
    const store = createTokenStore(memorySecrets(), {
      GOOGLE_CLIENT_ID: "env-id",
    });

    expect(await store.clientForSignIn()).toBeNull();
  });

  it("explains a Keychain failure without the original error", async () => {
    const locked = () => {
      throw new Error("refresh-1");
    };
    const store = createTokenStore(
      { get: locked, set: locked, delete: locked },
      {},
    );

    for (const attempt of [
      store.load(),
      store.save(CONNECTION),
      store.remove(),
    ]) {
      const error = await attempt.catch((e: unknown) => e);
      expect(error).toBeInstanceOf(SetupError);
      expect(String(error)).toContain("macOS Keychain could not be used");
      expect(String(error)).not.toContain("refresh-1");
    }
  });
});
