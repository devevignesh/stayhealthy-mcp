import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { afterAll, beforeAll, expect, it } from "vitest";
import { PROJECT_ROOT } from "../../src/shared/project.js";

let home: string;
beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), "stayhealthy-stdio-"));
  execFileSync("npm", ["run", "build"], { cwd: PROJECT_ROOT });
}, 60_000);
afterAll(() => {
  rmSync(home, { recursive: true });
});

// It does not call a tool, because that would read the real Keychain.
it("serves the built server with only protocol messages on stdout", async () => {
  const server = spawn(
    process.execPath,
    [join(PROJECT_ROOT, "dist/mcp-server/index.js")],
    { env: { STAYHEALTHY_HOME: home }, stdio: "pipe" },
  );
  const messages: { jsonrpc?: string; id?: number; result?: unknown }[] = [];
  const send = (message: object) =>
    server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  send({
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    },
  });
  for await (const line of createInterface({ input: server.stdout })) {
    const message = JSON.parse(line);
    messages.push(message);
    if (message.id === 1) {
      send({ method: "notifications/initialized" });
      send({ id: 2, method: "tools/list" });
    }
    if (message.id === 2) server.stdin.end();
  }

  expect(messages.map((m) => m.jsonrpc)).toEqual(["2.0", "2.0"]);
  expect(JSON.stringify(messages[1]?.result)).toContain(
    "get_connection_status",
  );
}, 20_000);
