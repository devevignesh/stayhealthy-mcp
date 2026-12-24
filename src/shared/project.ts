import { fileURLToPath } from "node:url";

/** The package root, from both src/shared and dist/shared. */
export const PROJECT_ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** A CLI command the user can paste into a terminal from any folder. */
export function cliCommand(args: string): string {
  return `npm --prefix ${JSON.stringify(PROJECT_ROOT)} run cli -- ${args}`;
}
