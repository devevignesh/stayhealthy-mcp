import { existsSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "../shared/project.js";
import type { CliIo } from "./io.js";

/** Prints the Claude Desktop entry. It never edits Claude's own file. */
export function runMcp(
  args: readonly string[],
  io: CliIo,
  env: NodeJS.ProcessEnv,
): number {
  if (args.length !== 1 || args[0] !== "config") {
    io.err("Usage: npm run cli -- mcp config");
    return 1;
  }
  const entry = join(PROJECT_ROOT, "dist/mcp-server/index.js");
  const home = env.STAYHEALTHY_HOME;
  io.out(
    JSON.stringify(
      {
        mcpServers: {
          stayhealthy: {
            command: process.execPath,
            args: [entry],
            ...(home ? { env: { STAYHEALTHY_HOME: home } } : {}),
          },
        },
      },
      null,
      2,
    ),
  );
  if (!existsSync(entry)) {
    io.err("The server is not built yet. Run: npm run build");
  }
  return 0;
}
