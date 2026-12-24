import { z } from "zod";
import { type SecretStore, usingKeychain } from "../../shared/secrets.js";
import type { GoogleClient, GoogleGrant } from "./oauth.js";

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

export function createTokenStore(
  secrets: SecretStore,
  env: NodeJS.ProcessEnv,
): TokenStore {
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
