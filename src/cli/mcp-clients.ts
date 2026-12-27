import { execFile } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { PROJECT_ROOT } from "../shared/project.js";
import { SetupError } from "../shared/setup-error.js";

export const SERVER_FILE = join(PROJECT_ROOT, "dist/mcp-server/index.js");
const SERVER_NAME = "stayhealthy";

export interface ServerEntry {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

/** An AI app on this Mac that can start StayHealthy. */
export interface McpClient {
  name: string;
  /** What the user must do before the app sees the change. */
  afterwards: string;
  /** Replaces an earlier StayHealthy entry and keeps everything else. */
  connect(entry: ServerEntry): Promise<void>;
}

export function serverEntry(env: NodeJS.ProcessEnv): ServerEntry {
  const home = env.STAYHEALTHY_HOME;
  return {
    command: process.execPath,
    args: [SERVER_FILE],
    ...(home ? { env: { STAYHEALTHY_HOME: home } } : {}),
  };
}

type Run = (command: string, args: string[]) => Promise<unknown>;

const runCommand: Run = (command, args) =>
  // Another folder's own settings must not affect the result.
  promisify(execFile)(command, args, { cwd: homedir(), timeout: 30_000 });

export async function findMcpClients(
  options: { home?: string; applications?: string; run?: Run } = {},
): Promise<McpClient[]> {
  const {
    home = homedir(),
    applications = "/Applications",
    run = runCommand,
  } = options;
  const clients: McpClient[] = [];

  const settings = join(home, "Library/Application Support/Claude");
  if (
    [
      settings,
      join(applications, "Claude.app"),
      join(home, "Applications/Claude.app"),
    ].some((path) => existsSync(path))
  ) {
    clients.push({
      name: "Claude Desktop",
      afterwards: "Quit Claude Desktop with Command-Q, then open it again.",
      connect: async (entry) =>
        addToConfig(join(settings, "claude_desktop_config.json"), entry),
    });
  }

  const hasClaudeCode = await run("claude", ["--version"]).then(
    () => true,
    () => false,
  );
  if (hasClaudeCode) {
    clients.push({
      name: "Claude Code",
      afterwards: "Start a new Claude Code session.",
      connect: (entry) => addToClaudeCode(entry, run),
    });
  }
  return clients;
}

const configSchema = z.looseObject({
  mcpServers: z.record(z.string(), z.unknown()).optional(),
});

export function addToConfig(path: string, entry: ServerEntry): void {
  const exists = existsSync(path);
  // Follow a link, so the user's real file is changed and the link is kept.
  const file = exists ? realpathSync(path) : path;
  const text = exists ? readFileSync(file, "utf8") : "";
  let config: z.infer<typeof configSchema>;
  try {
    config = configSchema.parse(text.trim() === "" ? {} : JSON.parse(text));
  } catch {
    throw new SetupError(
      `${path} is not valid, so it was not changed. Fix it, or add the entry from this command by hand: npm run cli -- mcp config`,
    );
  }
  const updated = {
    ...config,
    mcpServers: { ...config.mcpServers, [SERVER_NAME]: entry },
  };

  mkdirSync(dirname(file), { recursive: true });
  if (exists) copyFileSync(file, `${file}.stayhealthy-backup`);
  const temporary = `${file}.stayhealthy-new`;
  try {
    // Other entries can hold secrets, so the file never becomes more readable.
    const mode = exists ? statSync(file).mode & 0o777 : 0o600;
    writeFileSync(temporary, `${JSON.stringify(updated, null, 2)}\n`, { mode });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

async function addToClaudeCode(entry: ServerEntry, run: Run): Promise<void> {
  // Claude Code refuses to replace an entry. Failing here means there is none.
  await run("claude", ["mcp", "remove", "--scope", "user", SERVER_NAME]).catch(
    () => {},
  );
  const json = JSON.stringify({ type: "stdio", ...entry });
  try {
    await run("claude", [
      "mcp",
      "add-json",
      "--scope",
      "user",
      SERVER_NAME,
      json,
    ]);
  } catch {
    throw new SetupError(
      `Claude Code did not accept the server. Try it yourself: claude mcp add-json --scope user ${SERVER_NAME} '${json}'`,
    );
  }
}
