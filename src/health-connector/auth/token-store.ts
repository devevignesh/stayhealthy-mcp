import { AsyncEntry } from "@napi-rs/keyring";
import { z } from "zod";
import { SetupError } from "../../shared/setup-error.js";
import type { GoogleClient, GoogleGrant } from "./oauth.js";

export interface SecretStore {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  /** Returns false if there was nothing to delete. */
  delete(name: string): Promise<boolean>;
}

/** A grant only works with the client that obtained it, so they stay together. */
export interface GoogleConnection {
  client: GoogleClient;
  grant: GoogleGrant;
}

export interface TokenStore {
  /** The environment's client if set, otherwise the one used last time. */
  clientForSignIn(): Promise<GoogleClient | null>;
  load(): Promise<GoogleConnection | null>;
  save(connection: GoogleConnection): Promise<void>;
  /** Returns false if nothing was stored. */
  remove(): Promise<boolean>;
}

const KEYCHAIN_SERVICE = "stayhealthy";
const CONNECTION_NAME = "google";

const clientSchema = z.object({
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
});
const connectionSchema = z.object({
  client: clientSchema,
  grant: z.object({
    refreshToken: z.string().min(1),
    scopes: z.array(z.string()),
    obtainedAt: z.iso.datetime(),
  }),
});

export const keychain: SecretStore = {
  get: (name) => new AsyncEntry(KEYCHAIN_SERVICE, name).getPassword(),
  set: (name, value) =>
    new AsyncEntry(KEYCHAIN_SERVICE, name).setPassword(value),
  delete: (name) => new AsyncEntry(KEYCHAIN_SERVICE, name).deleteCredential(),
};

export function createTokenStore(
  secrets: SecretStore,
  env: NodeJS.ProcessEnv,
): TokenStore {
  async function usingKeychain<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch {
      // The original error is dropped in case it holds the stored value.
      throw new SetupError(
        "The macOS Keychain could not be used. Unlock it, allow access, then try again.",
      );
    }
  }

  async function load(): Promise<GoogleConnection | null> {
    const raw = await usingKeychain(() => secrets.get(CONNECTION_NAME));
    if (raw === null) return null;
    try {
      return connectionSchema.parse(JSON.parse(raw));
    } catch {
      return null;
    }
  }
  return {
    load,
    save: (connection) =>
      usingKeychain(() =>
        secrets.set(CONNECTION_NAME, JSON.stringify(connection)),
      ),
    remove: () => usingKeychain(() => secrets.delete(CONNECTION_NAME)),
    async clientForSignIn() {
      const fromEnv = clientSchema.safeParse({
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
      });
      return fromEnv.success ? fromEnv.data : ((await load())?.client ?? null);
    },
  };
}
