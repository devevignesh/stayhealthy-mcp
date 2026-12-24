import { deleteDataDirectory, listDataFiles } from "../db/connection.js";
import {
  SECRET_NAMES,
  SECRETS,
  type SecretStore,
  usingKeychain,
} from "../shared/secrets.js";
import { GOOGLE_CONNECTIONS_URL } from "./disconnect.js";
import type { CliIo } from "./io.js";

export async function runData(
  args: readonly string[],
  io: CliIo,
  { directory, secrets }: { directory: string; secrets: SecretStore },
): Promise<number> {
  if (args.length !== 1 || args[0] !== "delete-all") {
    io.err("Usage: npm run cli -- data delete-all");
    return 1;
  }
  if (!io.interactive) {
    io.err("Deleting data needs an interactive terminal.");
    return 1;
  }

  const files = listDataFiles(directory);
  const stored: string[] = [];
  for (const name of SECRET_NAMES) {
    const value = await usingKeychain(() => secrets.get(name));
    if (value !== null) stored.push(SECRETS[name]);
  }
  if (files.length === 0 && stored.length === 0) {
    io.out(`Nothing to delete in the Keychain or ${directory}.`);
    return 0;
  }

  io.out(
    [
      "This permanently deletes from this Mac:",
      ...stored.map((label) => `  - Keychain: ${label}`),
      ...(files.length > 0
        ? [`  - ${directory}: all health data, advice and consent records`]
        : [`No health data was found in ${directory}.`]),
    ].join("\n"),
  );
  if ((await io.ask("\nType delete to continue: ")).trim() !== "delete") {
    io.err("Nothing changed.");
    return 1;
  }

  // First, because it checks the folder again and can still refuse.
  deleteDataDirectory(directory);
  for (const name of SECRET_NAMES) {
    await usingKeychain(() => secrets.delete(name));
  }

  io.out(
    `Deleted. Quit Claude, or remove StayHealthy from its settings, because it creates the folder again when it starts.\nGoogle still lists the permission you gave. Remove it at ${GOOGLE_CONNECTIONS_URL}`,
  );
  return 0;
}
