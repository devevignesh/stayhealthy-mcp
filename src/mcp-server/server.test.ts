import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it } from "vitest";
import type { AdviceBase } from "../advice-kb/index.js";
import type {
  ConnectionStatus,
  HealthConnector,
} from "../health-connector/index.js";
import { SetupError } from "../shared/setup-error.js";
import { createServer } from "./server.js";
import type { LogEntry } from "./tool.js";

const READY: ConnectionStatus = {
  googleConnected: true,
  missingFeatures: [],
  aiConsent: true,
};

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanups.splice(0)) await close();
});

async function connect(status: () => Promise<ConnectionStatus>) {
  const logs: LogEntry[] = [];
  const connector = {
    getConnectionStatus: status,
  } as HealthConnector;
  const server = createServer({
    connector,
    advice: {} as AdviceBase,
    log: (entry) => logs.push(entry),
    now: () => new Date(),
  });
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  cleanups.push(() => client.close());
  const call = () => client.callTool({ name: "get_connection_status" });
  return { call, logs };
}

describe("get_connection_status", () => {
  it.each([
    [
      "not connected",
      { googleConnected: false, aiConsent: false },
      "auth google",
    ],
    ["no consent", { aiConsent: false }, "consent ai grant"],
    ["a declined scope", { missingFeatures: ["sleep"] }, "auth google"],
  ] as const)("gives the next command when %s", async (_, change, command) => {
    const { call } = await connect(async () => ({
      ...READY,
      ...change,
      missingFeatures: "missingFeatures" in change ? ["sleep"] : [],
    }));

    const result = await call();
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      next_step: expect.stringMatching(
        new RegExp(`npm --prefix "/.*" run cli -- ${command}$`),
      ),
    });
  });

  it("has no next step when everything is ready", async () => {
    const { call, logs } = await connect(async () => READY);

    expect((await call()).structuredContent).toEqual({
      google_connected: true,
      missing_permissions: [],
      ai_consent: true,
      next_step: null,
    });
    expect(logs).toEqual([
      {
        tool: "get_connection_status",
        ms: expect.any(Number),
        result: "ok",
      },
    ]);
  });

  it("explains a setup problem", async () => {
    const { call } = await connect(async () => {
      throw new SetupError("Unlock the Keychain.");
    });

    const result = await call();
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      code: "setup_error",
      message: "Unlock the Keychain.",
    });
  });

  it("hides an unexpected error and logs a matching reference", async () => {
    const { call, logs } = await connect(async () => {
      throw new Error("steps were 4321");
    });

    const result = await call();
    expect(result.isError).toBe(true);
    expect(logs[0]?.reference).toBeTruthy();
    expect(result.structuredContent).toMatchObject({
      code: "internal_error",
      message: expect.stringContaining(logs[0]?.reference ?? ""),
    });
    expect(logs[0]?.error).toMatch(/^Error at .*server\.test\.ts/);
    expect(JSON.stringify([result, logs])).not.toContain("4321");
  });
});
