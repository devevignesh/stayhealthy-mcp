import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AdviceBase } from "../advice-kb/index.js";
import { type AppDatabase, openDatabase } from "../db/connection.js";
import { openGoalEngine } from "../goal-engine/index.js";
import { createHealthClient } from "../health-connector/api/client.js";
import { createHealthConnector } from "../health-connector/connector.js";
import {
  type ConsentLog,
  createConsentLog,
  GOOGLE_SCOPES,
} from "../health-connector/index.js";
import { createServer } from "./server.js";
import type { LogEntry } from "./tool.js";

const PERSONAL_DATA_TOOLS = [
  "get_device_status",
  "get_activity_summary",
  "get_sleep_summary",
  "assess_walking",
  "list_goals",
];

let directory: string;
let db: AppDatabase;
let consent: ConsentLog;
let client: Client;
let logs: LogEntry[];
let connected: boolean;
let keychainReads: number;
let requests: string[];
let healthReply: () => Response;

beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), "stayhealthy-mcp-"));
  db = openDatabase(directory);
  consent = createConsentLog(db, () => new Date());
  logs = [];
  connected = true;
  keychainReads = 0;
  requests = [];
  healthReply = () =>
    Response.json({
      pairedDevices: [
        {
          deviceType: "TRACKER",
          deviceVersion: "Fitbit Air",
          lastSyncTime: "2026-12-24T09:30:00Z",
          macAddress: "AA:BB:CC:DD:EE:FF",
        },
      ],
    });
  const store = {
    load: async () => {
      keychainReads += 1;
      if (!connected) return null;
      return {
        client: { clientId: "id", clientSecret: "client-secret" },
        grant: {
          refreshToken: "refresh-secret",
          scopes: [...GOOGLE_SCOPES],
          obtainedAt: "2026-12-24T06:00:00.000Z",
        },
      };
    },
  };
  const connector = createHealthConnector({
    store,
    consent,
    db,
    now: () => new Date(),
    client: createHealthClient({
      store,
      fetch: async (input) => {
        const url = String(input instanceof Request ? input.url : input);
        requests.push(url);
        return url.includes("oauth2.googleapis.com")
          ? Response.json({ access_token: "access-secret", expires_in: 3599 })
          : healthReply();
      },
      now: () => new Date(),
      sleep: async () => {},
      random: () => 0,
    }),
  });
  const server = createServer({
    connector,
    advice: {} as AdviceBase,
    goals: openGoalEngine({
      db,
      connector,
      advice: { get: () => null },
      now: () => new Date(),
    }),
    log: (entry) => logs.push(entry),
    now: () => new Date(),
  });
  client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
});

afterEach(async () => {
  await client.close();
  db.$client.close();
  rmSync(directory, { recursive: true });
});

describe.each(PERSONAL_DATA_TOOLS)("%s consent", (name) => {
  it("reads nothing and asks for consent while access is off", async () => {
    const result = await client.callTool({ name });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({
      code: "consent_required",
      message: expect.any(String),
      next_step: expect.stringMatching(/consent ai grant$/),
    });
    expect(keychainReads).toBe(0);
    expect(requests).toEqual([]);
  });

  it("stops at the next call after access is revoked", async () => {
    consent.grantAi();
    expect((await client.callTool({ name })).isError).toBeFalsy();
    const before = requests.length;

    consent.revokeAi();
    expect((await client.callTool({ name })).structuredContent).toMatchObject({
      code: "consent_required",
    });
    expect(requests).toHaveLength(before);
  });
});

it("returns nothing if access is revoked while a tool is running", async () => {
  consent.grantAi();
  const reply = healthReply;
  healthReply = () => {
    consent.revokeAi();
    return reply();
  };
  const result = await client.callTool({ name: "get_device_status" });

  expect(result.structuredContent).toMatchObject({ code: "consent_required" });
  expect(JSON.stringify(result)).not.toContain("Fitbit Air");
});

describe("get_device_status", () => {
  beforeEach(() => consent.grantAi());

  it("returns devices and last sync times", async () => {
    const result = await client.callTool({ name: "get_device_status" });

    expect(result.structuredContent).toEqual({
      devices: [
        {
          name: "Fitbit Air",
          type: "TRACKER",
          last_sync_time: "2026-12-24T09:30:00.000Z",
        },
      ],
    });
    expect(JSON.stringify(result.content)).toContain("Fitbit Air");
    expect(logs).toEqual([
      { tool: "get_device_status", ms: expect.any(Number), result: "ok" },
    ]);
  });

  it("explains an expected failure", async () => {
    connected = false;
    const result = await client.callTool({ name: "get_device_status" });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({
      code: "not_connected",
      message: "StayHealthy is not connected to Google Health.",
      next_step: expect.stringMatching(/auth google$/),
    });
    expect(logs[0]?.result).toBe("not_connected");
  });

  it("never returns or logs tokens or Google's reply", async () => {
    healthReply = () =>
      Response.json({ error: { message: "private detail" } }, { status: 500 });
    const result = await client.callTool({ name: "get_device_status" });

    expect(result.structuredContent).toMatchObject({ code: "unavailable" });
    expect(JSON.stringify([result, logs])).not.toMatch(/secret|private detail/);
  });
});
