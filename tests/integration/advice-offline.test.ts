import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openAdviceBase } from "../../src/advice-kb/index.js";
import { run } from "../../src/cli/index.js";
import { openDatabase } from "../../src/db/connection.js";
import { openGoalEngine } from "../../src/goal-engine/index.js";
import { openHealthConnector } from "../../src/health-connector/index.js";
import { createServer } from "../../src/mcp-server/server.js";

/** Every attempt to use the network or read a saved credential. */
const attempts = vi.hoisted(() => [] as string[]);

vi.mock("../../src/shared/secrets.js", async (original) => ({
  ...(await original<object>()),
  keychain: {
    get: async () => {
      attempts.push("keychain");
      return null;
    },
  },
}));

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "stayhealthy-offline-"));
  attempts.length = 0;
  vi.stubEnv("STAYHEALTHY_HOME", join(folder, "data"));
  vi.stubEnv("GOOGLE_CLIENT_ID", undefined);
  vi.stubEnv("GOOGLE_CLIENT_SECRET", undefined);
  // Both fetch and Node's own clients end up here.
  vi.spyOn(Socket.prototype, "connect").mockImplementation(() => {
    attempts.push("network");
    throw new Error("blocked");
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(folder, { recursive: true });
});

it("really blocks the network", async () => {
  await expect(fetch("http://127.0.0.1:8080")).rejects.toThrow();
  expect(attempts).toEqual(["network"]);
});

it("adds, shares and finds advice with no account and no network", async () => {
  const output: string[] = [];
  const cli = (...args: string[]) =>
    run(args, {
      interactive: true,
      ask: async () => "yes",
      out: (text) => output.push(text),
      err: (text) => output.push(text),
    });
  const text = "Walk after dinner.\n";
  const file = join(folder, "walking.md");
  writeFileSync(file, text);

  expect(await cli("source", "add", "file", file)).toBe(0);
  output.length = 0;
  expect(await cli("advice", "search", "dinner")).toBe(0);
  expect(output.join("\n")).toContain("Walk after dinner.");

  const db = openDatabase(join(folder, "data"));
  const now = () => new Date();
  const connector = openHealthConnector(db, process.env);
  const advice = openAdviceBase(db, now);
  const server = createServer({
    connector,
    advice,
    goals: openGoalEngine({ db, connector, advice, now }),
    log: () => {},
    now,
  });
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const found = await client.callTool({
    name: "search_health_advice",
    arguments: { text: "dinner" },
  });
  expect(found.structuredContent).toMatchObject({
    items: [{ source: "walking", original_text: text }],
  });
  expect(attempts).toEqual([]);

  const status = await client.callTool({ name: "get_connection_status" });
  expect(status.structuredContent).toMatchObject({
    google_connected: false,
    next_step: null,
  });
  expect(attempts).not.toContain("network");
  await client.close();
  db.$client.close();
});
