import { AsyncEntry } from "@napi-rs/keyring";
import { SetupError } from "./setup-error.js";

/**
 * Every Keychain entry StayHealthy may store, with the name shown to the user.
 * `data delete-all` deletes all of them, so a new entry must be added here.
 */
export const SECRETS = {
  google: "Google sign-in and OAuth client",
} as const;

export type SecretName = keyof typeof SECRETS;
export const SECRET_NAMES = Object.keys(SECRETS) as SecretName[];

export interface SecretStore {
  get(name: SecretName): Promise<string | null>;
  set(name: SecretName, value: string): Promise<void>;
  /** Returns false if there was nothing to delete. */
  delete(name: SecretName): Promise<boolean>;
}

const KEYCHAIN_SERVICE = "stayhealthy";

export const keychain: SecretStore = {
  get: (name) => new AsyncEntry(KEYCHAIN_SERVICE, name).getPassword(),
  set: (name, value) =>
    new AsyncEntry(KEYCHAIN_SERVICE, name).setPassword(value),
  delete: (name) => new AsyncEntry(KEYCHAIN_SERVICE, name).deleteCredential(),
};

export async function usingKeychain<T>(
  operation: () => Promise<T>,
): Promise<T> {
  try {
    return await operation();
  } catch {
    // The original error is dropped in case it holds the stored value.
    throw new SetupError(
      "The macOS Keychain could not be used. Unlock it, allow access, then try again.",
    );
  }
}
