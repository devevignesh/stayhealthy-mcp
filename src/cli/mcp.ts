import { existsSync } from "node:fs";
import { SetupError } from "../shared/setup-error.js";
import type { CliIo } from "./io.js";
import {
  findMcpClients,
  type McpClient,
  SERVER_FILE,
  serverEntry,
} from "./mcp-clients.js";

export interface McpDeps {
  findClients(): Promise<McpClient[]>;
  isBuilt(): boolean;
}

const defaultDeps: McpDeps = {
  findClients: () => findMcpClients(),
  isBuilt: () => existsSync(SERVER_FILE),
};

export async function runMcp(
  args: readonly string[],
  io: CliIo,
  env: NodeJS.ProcessEnv,
  deps: McpDeps = defaultDeps,
): Promise<number> {
  if (args.length === 1 && args[0] === "config") {
    io.out(
      JSON.stringify(
        { mcpServers: { stayhealthy: serverEntry(env) } },
        null,
        2,
      ),
    );
    if (!deps.isBuilt()) {
      io.err("The server is not built yet. Run: npm run build");
    }
    return 0;
  }
  if (args.length === 1 && args[0] === "install") return install(io, env, deps);
  io.err("Usage: npm run cli -- mcp <config|install>");
  return 1;
}

/** Adds StayHealthy to the AI apps on this Mac, if the user agrees. */
async function install(
  io: CliIo,
  env: NodeJS.ProcessEnv,
  deps: McpDeps,
): Promise<number> {
  if (!io.interactive) {
    io.err("Connecting an AI app needs an interactive terminal.");
    return 1;
  }
  if (!deps.isBuilt()) {
    io.err("The server is not built yet. Run: npm run build");
    return 1;
  }
  const clients = await deps.findClients();
  if (clients.length === 0) {
    io.err(
      "Claude Desktop and Claude Code were not found. Install one and run this again, or see the settings for another app with: npm run cli -- mcp config",
    );
    return 1;
  }

  let failed = 0;
  let connected = 0;
  for (const client of clients) {
    const answer = await io.ask(
      `\nAdd StayHealthy to ${client.name}? Type yes to add it: `,
    );
    if (answer.trim() !== "yes") {
      io.out(`${client.name} was not changed.`);
      continue;
    }
    try {
      await client.connect(serverEntry(env));
      connected += 1;
      io.out(`Added to ${client.name}. ${client.afterwards}`);
    } catch (error) {
      if (!(error instanceof SetupError)) throw error;
      failed += 1;
      io.err(error.message);
    }
  }
  return failed === 0 && connected > 0 ? 0 : 1;
}
