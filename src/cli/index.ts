import { runAuth } from "./auth.js";
import { askOn, type CliIo } from "./io.js";

const USAGE = `Usage: npm run cli -- <command>

Commands:
  auth google  Sign in to Google Health

Options:
  -h, --help  Show this help`;

/** Runs one command and returns the process exit code. */
export async function run(argv: readonly string[], io: CliIo): Promise<number> {
  const [command, ...args] = argv;
  if (command === "--help" || command === "-h") {
    io.out(USAGE);
    return 0;
  }
  if (command === "auth") return runAuth(args, io);
  if (command !== undefined) {
    io.err(`Unknown command: ${command}\n`);
  }
  io.err(USAGE);
  return 1;
}

if (import.meta.main) {
  process.exitCode = await run(process.argv.slice(2), {
    interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    out: (text) => console.log(text),
    err: (text) => console.error(text),
    ask: askOn(process.stdin, process.stdout),
  });
}
