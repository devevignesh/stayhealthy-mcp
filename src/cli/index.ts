export interface CliIo {
  out(text: string): void;
  err(text: string): void;
}

const USAGE = `Usage: npm run cli -- <command>

Options:
  -h, --help  Show this help`;

/** Runs one command and returns the process exit code. */
export async function run(argv: readonly string[], io: CliIo): Promise<number> {
  const [command] = argv;
  if (command === "--help" || command === "-h") {
    io.out(USAGE);
    return 0;
  }
  if (command !== undefined) {
    io.err(`Unknown command: ${command}\n`);
  }
  io.err(USAGE);
  return 1;
}

if (import.meta.main) {
  process.exitCode = await run(process.argv.slice(2), {
    out: (text) => console.log(text),
    err: (text) => console.error(text),
  });
}
