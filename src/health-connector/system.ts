import type { AppDatabase } from "../db/connection.js";
import { createHealthClient, systemDeps } from "./api/client.js";
import { createTokenStore, keychain } from "./auth/token-store.js";
import { createHealthConnector, type HealthConnector } from "./connector.js";
import { createConsentLog } from "./consent.js";

/** The connector with the real Keychain, network and clock. */
export function openHealthConnector(
  db: AppDatabase,
  env: NodeJS.ProcessEnv,
): HealthConnector {
  const store = createTokenStore(keychain, env);
  return createHealthConnector({
    store,
    consent: createConsentLog(db, systemDeps.now),
    client: createHealthClient({ store, ...systemDeps }),
    db,
    now: systemDeps.now,
  });
}
