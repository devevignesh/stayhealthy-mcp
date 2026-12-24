import type { AppDatabase } from "../db/connection.js";
import { revokeGrant } from "./auth/oauth.js";
import type { TokenStore } from "./auth/token-store.js";
import { deleteAllDays } from "./daily/store.js";

export interface Disconnection {
  wasConnected: boolean;
  /** False if another program is using the database. */
  dataDeleted: boolean;
  /** Failed includes having no usable sign-in to revoke. */
  revocation: "not_requested" | "done" | "failed";
}

/** Deletes local data first, so a slow or failed revocation cannot stop it. */
export async function disconnectGoogle(
  deps: {
    db: AppDatabase;
    store: Pick<TokenStore, "load" | "remove">;
    fetch: typeof fetch;
  },
  { revoke }: { revoke: boolean },
): Promise<Disconnection> {
  const connection = await deps.store.load();
  const wasConnected = await deps.store.remove();
  const dataDeleted = deleteAllDays(deps.db);
  if (!revoke) {
    return { wasConnected, dataDeleted, revocation: "not_requested" };
  }
  const revoked =
    connection !== null &&
    (await revokeGrant(connection.grant.refreshToken, deps.fetch));
  return {
    wasConnected,
    dataDeleted,
    revocation: revoked ? "done" : "failed",
  };
}
