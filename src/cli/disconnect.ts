import type { Disconnection } from "../health-connector/index.js";
import type { CliIo } from "./io.js";

export const GOOGLE_CONNECTIONS_URL =
  "https://myaccount.google.com/connections";

const REVOKE_WARNING = `This removes Google's permission as well as the data on this Mac.
Other apps that use the same Google Cloud project, such as another app,
may be signed out too.`;

export async function runDisconnect(
  args: readonly string[],
  io: CliIo,
  disconnect: (options: { revoke: boolean }) => Promise<Disconnection>,
): Promise<number> {
  const [service, flag, ...rest] = args;
  const revoke = flag === "--revoke";
  if (
    service !== "google" ||
    rest.length > 0 ||
    (flag !== undefined && !revoke)
  ) {
    io.err("Usage: npm run cli -- disconnect google [--revoke]");
    return 1;
  }
  if (revoke && !(await confirmRevoke(io))) return 1;

  const { wasConnected, dataDeleted, revocation } = await disconnect({
    revoke,
  });
  if (!wasConnected) io.out("StayHealthy was not connected to Google Health.");
  if (dataDeleted) {
    io.out(
      "The Google sign-in and all synced health data are deleted from this Mac.",
    );
  } else {
    io.err(
      "The Google sign-in is deleted, but another program is using the health data. Quit Claude and any database viewer, then run this command again.",
    );
  }
  io.out(
    "Your profile and walking goals are kept, including the average steps each goal started from. To delete everything: npm run cli -- data delete-all",
  );
  io.out(
    "The OAuth client was stored with the sign-in. To sign in again, set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET first.",
  );
  if (revocation === "done") io.out("Google access is revoked.");
  if (revocation === "not_requested") {
    io.out(
      `Google still lists the permission you gave. Remove it at ${GOOGLE_CONNECTIONS_URL}`,
    );
  }
  if (revocation === "failed") {
    io.err(
      `Google access could not be revoked. Remove it at ${GOOGLE_CONNECTIONS_URL}`,
    );
    return 1;
  }
  return dataDeleted ? 0 : 1;
}

async function confirmRevoke(io: CliIo): Promise<boolean> {
  if (!io.interactive) {
    io.err("Revoking access needs an interactive terminal.");
    return false;
  }
  io.out(REVOKE_WARNING);
  if ((await io.ask("\nType yes to continue: ")).trim() === "yes") return true;
  io.err("Nothing changed.");
  return false;
}
