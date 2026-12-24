import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AppDatabase, openDatabase } from "../db/connection.js";
import { consentEvents, dailyData } from "../db/schema.js";
import type { GoogleConnection } from "./auth/token-store.js";
import { disconnectGoogle } from "./disconnect.js";

const CONNECTION: GoogleConnection = {
  client: { clientId: "id", clientSecret: "client-secret" },
  grant: {
    refreshToken: "refresh-secret",
    scopes: [],
    obtainedAt: "2026-12-24T06:00:00.000Z",
  },
};
const MARKER = "health-value-marker";

let directory: string;
let db: AppDatabase;
let connection: GoogleConnection | null;
let hasEntry: boolean;
let requests: { url: string; body: string }[];
let reply: () => Promise<Response>;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "stayhealthy-disconnect-"));
  db = openDatabase(directory);
  connection = CONNECTION;
  hasEntry = true;
  requests = [];
  reply = async () => new Response("{}");
  db.insert(consentEvents)
    .values({ kind: "ai", action: "granted", textVersion: "1", recordedAt: "" })
    .run();
  for (let day = 0; day < 200; day++) {
    db.insert(dailyData)
      .values({
        metric: "steps",
        date: String(day),
        status: "recorded",
        value: { text: MARKER },
        complete: true,
        fetchedAt: "",
      })
      .run();
  }
});

afterEach(() => {
  db.$client.close();
  rmSync(directory, { recursive: true });
});

const disconnect = (revoke: boolean) =>
  disconnectGoogle(
    {
      db,
      store: {
        load: async () => connection,
        remove: async () => {
          const had = hasEntry;
          connection = null;
          hasEntry = false;
          return had;
        },
      },
      fetch: async (input, init) => {
        // Local data must already be gone if this request hangs or fails.
        expect(hasEntry).toBe(false);
        expect(db.select().from(dailyData).all()).toEqual([]);
        requests.push({ url: String(input), body: String(init?.body) });
        return reply();
      },
    },
    { revoke },
  );

describe("disconnectGoogle", () => {
  it("removes the sign-in and health data without contacting Google", async () => {
    expect(await disconnect(false)).toEqual({
      wasConnected: true,
      dataDeleted: true,
      revocation: "not_requested",
    });
    expect(hasEntry).toBe(false);
    expect(requests).toEqual([]);
    expect(db.select().from(dailyData).all()).toEqual([]);
    expect(db.select().from(consentEvents).all()).toHaveLength(1);
  });

  it("leaves no health value in the database files", async () => {
    await disconnect(false);
    for (const file of readdirSync(directory)) {
      expect(readFileSync(join(directory, file)).includes(MARKER)).toBe(false);
    }
  });

  it("revokes with the token in the body, not the URL", async () => {
    expect(await disconnect(true)).toEqual({
      wasConnected: true,
      dataDeleted: true,
      revocation: "done",
    });
    expect(requests).toEqual([
      {
        url: "https://oauth2.googleapis.com/revoke",
        body: "token=refresh-secret",
      },
    ]);
  });

  it.each([
    ["Google refuses", async () => new Response("{}", { status: 400 })],
    ["the network fails", () => Promise.reject(new Error("refresh-secret"))],
  ])("still deletes everything here when %s", async (_, failing) => {
    reply = failing;
    expect(await disconnect(true)).toEqual({
      wasConnected: true,
      dataDeleted: true,
      revocation: "failed",
    });
    expect(hasEntry).toBe(false);
  });

  it("says so, and still revokes, when another program blocks deletion", async () => {
    db.$client.pragma("busy_timeout = 10");
    const other = openDatabase(directory);
    other.$client.exec("BEGIN");
    other.select().from(dailyData).all();

    expect(await disconnect(true)).toEqual({
      wasConnected: true,
      dataDeleted: false,
      revocation: "done",
    });
    other.$client.close();
    expect(await disconnect(false)).toMatchObject({ dataDeleted: true });
  });

  it("clears leftovers when not connected, and cannot revoke", async () => {
    connection = null;
    hasEntry = false;
    expect(await disconnect(true)).toEqual({
      wasConnected: false,
      dataDeleted: true,
      revocation: "failed",
    });
    expect(requests).toEqual([]);
    expect(db.select().from(dailyData).all()).toEqual([]);
  });
});
