import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import Database from "better-sqlite3";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openAdviceBase } from "../../src/advice-kb/index.js";
import { run } from "../../src/cli/index.js";
import { openDatabase } from "../../src/db/connection.js";
import { openGoalEngine } from "../../src/goal-engine/index.js";
import {
  GOOGLE_SCOPES,
  openHealthConnector,
} from "../../src/health-connector/index.js";
import { createServer } from "../../src/mcp-server/server.js";
import { logToStderr } from "../../src/mcp-server/tool.js";
import { dateParts, datesIn, lastDays } from "../../src/shared/dates.js";

const TOKENS = /marker-(id|secret|code|access|refresh)/;
const STEPS = 48151;
const MINUTES = 1337;
const ADVICE = /marker-(name|author|title|text|query)/;
const QUOTE = "Aim for 8,000 steps a day. marker-text";
const HEALTH_VALUES = new RegExp(`${STEPS}|${MINUTES}|marker-body`);

const fakes = vi.hoisted(() => {
  const fakes = {
    keychain: new Map<string, string>(),
    openBrowser: (_url: string) => {},
    realFetch: globalThis.fetch,
    reply: (_url: URL): Response => {
      throw new Error("not ready");
    },
  };
  // Before the imports, because the health client keeps the fetch it finds.
  globalThis.fetch = async (input) =>
    fakes.reply(new URL(input instanceof Request ? input.url : input));
  return fakes;
});

vi.mock("../../src/shared/secrets.js", async (original) => ({
  ...(await original<object>()),
  keychain: {
    get: async (name: string) => fakes.keychain.get(name) ?? null,
    set: async (name: string, value: string) => {
      fakes.keychain.set(name, value);
    },
    delete: async (name: string) => fakes.keychain.delete(name),
  },
}));
vi.mock("node:child_process", async (original) => ({
  ...(await original<object>()),
  execFile: (_file: string, [url]: [string], done: (e: null) => void) => {
    fakes.openBrowser(url);
    done(null);
  },
}));

let home: string;
let failWith: (() => Response) | null;
/** Everything written to stderr or the console. */
let logs: string[];
/** Everything the CLI printed as a normal answer. */
let output: string[];

beforeEach(async () => {
  home = join(mkdtempSync(join(tmpdir(), "stayhealthy-privacy-")), "data");
  failWith = null;
  logs = [];
  output = [];
  fakes.keychain.clear();
  fakes.openBrowser = (url) => {
    const { searchParams } = new URL(url);
    const callback = new URL(searchParams.get("redirect_uri") ?? "");
    callback.searchParams.set("code", "marker-code");
    callback.searchParams.set("state", searchParams.get("state") ?? "");
    void fakes.realFetch(callback);
  };
  vi.stubEnv("STAYHEALTHY_HOME", home);
  vi.stubEnv("GOOGLE_CLIENT_ID", "marker-id");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "marker-secret");
  fakes.reply = googleReply;
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => {
      logs.push(args.map(String).join(" "));
    });
  }
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    logs.push(String(chunk));
    return true;
  });

  const file = join(home, "..", "advice.json");
  const item = {
    id: "1",
    title: "marker-title",
    documents: [`${QUOTE} marker-query`],
  };
  writeFileSync(
    file,
    JSON.stringify({ format: "stayhealthy-advice", version: 1, items: [item] }),
  );
  const names = "--name marker-name --author marker-author";
  expect(await cli(`source add file ${file} ${names}`)).toBe(0);
  expect(await cli("profile set", "1980", "", "no")).toBe(0);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(join(home, ".."), { recursive: true });
});

function googleReply(url: URL): Response {
  if (url.pathname === "/token") {
    return Response.json({
      access_token: "marker-access",
      refresh_token: "marker-refresh",
      scope: GOOGLE_SCOPES.join(" "),
      expires_in: 3599,
    });
  }
  if (url.pathname === "/revoke") return new Response("{}");
  if (failWith && !url.pathname.endsWith("/identity")) return failWith();

  const now = new Date();
  const days = datesIn(lastDays(30, now)).map((date) => ({
    civilStartTime: { date: dateParts(date) },
  }));
  if (url.pathname.endsWith("/pairedDevices")) {
    return Response.json({
      pairedDevices: [
        { deviceType: "TRACKER", lastSyncTime: now.toISOString() },
      ],
    });
  }
  if (url.pathname.includes("/steps/")) {
    return Response.json({
      rollupDataPoints: days.map((day) => ({
        ...day,
        steps: { countSum: String(STEPS) },
      })),
    });
  }
  if (url.pathname.includes("/active-minutes/")) {
    const activeMinutesRollupByActivityLevel = [
      { activityLevel: "LIGHT", activeMinutesSum: String(MINUTES) },
    ];
    return Response.json({
      rollupDataPoints: days.map((day) => ({
        ...day,
        activeMinutes: { activeMinutesRollupByActivityLevel },
      })),
    });
  }
  if (url.pathname.includes("/sleep/")) {
    return Response.json({
      dataPoints: [
        {
          sleep: {
            interval: {
              startTime: now.toISOString(),
              endTime: now.toISOString(),
              endUtcOffset: `${-now.getTimezoneOffset() * 60}s`,
            },
            summary: { minutesAsleep: String(MINUTES) },
          },
        },
      ],
    });
  }
  return Response.json({});
}

/**
 * Runs one command, giving the answers in order and the last one from then on.
 * A crash is logged as Node would print it.
 */
async function cli(command: string, ...answers: string[]): Promise<number> {
  try {
    return await run(command.split(" "), {
      interactive: true,
      ask: async () =>
        (answers.length > 1 ? answers.shift() : answers[0]) ?? "yes",
      out: (text) => output.push(text),
      err: (text) => logs.push(text),
    });
  } catch (error) {
    logs.push(inspectError(error));
    return 1;
  }
}

function inspectError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return [
    error.stack,
    error.message,
    JSON.stringify(error),
    error.cause ? inspectError(error.cause) : "",
  ].join("\n");
}

async function callEveryTool() {
  const db = openDatabase(home);
  const now = () => new Date();
  const connector = openHealthConnector(db, process.env);
  const advice = openAdviceBase(db, now);
  const server = createServer({
    connector,
    advice,
    goals: openGoalEngine({ db, connector, advice, now }),
    log: logToStderr,
    now,
  });
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const { tools } = await client.listTools();
  const results = [];
  const inputs: Record<string, Record<string, unknown>> = {
    search_health_advice: { text: "marker-query" },
    get_advice: { advice_id: "1" },
    create_goal_proposal: {
      advice_id: "1",
      target_steps: 8000,
      target_quote: QUOTE,
    },
    get_goal_progress: { goal_id: "1" },
  };
  for (const { name } of tools) {
    results.push(
      await client.callTool({ name, arguments: inputs[name] ?? {} }),
    );
  }
  await client.close();
  db.$client.close();
  return results;
}

function expectNothingLeaked() {
  expect(logs.join("\n")).not.toMatch(TOKENS);
  expect(logs.join("\n")).not.toMatch(HEALTH_VALUES);
  expect(logs.join("\n")).not.toMatch(ADVICE);
  // The sign-in URL has to contain the client ID, which is not a secret.
  const answers = output.join("\n").replace(/client_id=marker-id/g, "");
  expect(answers).not.toMatch(TOKENS);
}

it("keeps tokens and health values out of logs in normal use", async () => {
  expect(await cli("auth google")).toBe(0);
  expect(await cli("consent ai grant")).toBe(0);
  expect(await cli("consent ai status")).toBe(0);
  expect(await cli("devices")).toBe(0);
  expect(await cli("sync --days 3")).toBe(0);
  await cli("mcp config");
  await callEveryTool();
  expect(await cli("goals list")).toBe(0);
  expect(await cli("goals review 1", "approve")).toBe(0);
  const results = await callEveryTool();

  // Otherwise this test would pass without any data to leak.
  expect(output.join("\n")).toContain(String(STEPS));
  expect(JSON.stringify(results)).toContain(String(MINUTES));
  expect(JSON.stringify(results)).toContain("marker-text");
  expect(results.filter((result) => result.isError)).toEqual([]);
  expect(logs.join("\n")).toContain("get_sleep_summary");
  expect(JSON.stringify(results)).not.toMatch(TOKENS);
  for (const file of readdirSync(home)) {
    expect(readFileSync(join(home, file), "latin1")).not.toMatch(TOKENS);
  }

  expect(await cli("consent ai revoke")).toBe(0);
  expect(await cli("disconnect google --revoke")).toBe(0);
  for (const file of readdirSync(home)) {
    expect(readFileSync(join(home, file), "latin1")).not.toMatch(HEALTH_VALUES);
  }
  expect(await cli("auth google")).toBe(0);
  expect(await cli("data delete-all", "delete")).toBe(0);
  expect(fakes.keychain.size).toBe(0);
  expect(existsSync(home)).toBe(false);
  expectNothingLeaked();
});

it.each([
  [
    "refuses a request",
    "unavailable",
    () => new Response("marker-body marker-access", { status: 403 }),
  ],
  [
    "sends malformed data",
    "invalid_response",
    () =>
      Response.json({
        pairedDevices: "marker-body",
        rollupDataPoints: "marker-body",
        dataPoints: "marker-body",
      }),
  ],
])("keeps them out of errors when Google %s", async (_, code, reply) => {
  await cli("auth google");
  await cli("consent ai grant");
  failWith = reply;

  expect(await cli("devices")).toBe(1);
  expect(await cli("sync --days 3")).toBe(1);
  const results = await callEveryTool();

  const failures = results.filter((result) => result.isError);
  expect(failures.map((result) => result.structuredContent)).toEqual(
    [code, code, code, code, code, "goal_not_found"].map((code) =>
      expect.objectContaining({ code }),
    ),
  );
  expect(JSON.stringify(results)).not.toMatch(TOKENS);
  expect(JSON.stringify(results)).not.toMatch(HEALTH_VALUES);
  expectNothingLeaked();
});

it("keeps them out of errors when data cannot be saved", async () => {
  await cli("auth google");
  await cli("consent ai grant");
  const database = new Database(join(home, "stayhealthy.db"));
  database.exec(
    "CREATE TRIGGER fail BEFORE INSERT ON daily_data BEGIN SELECT RAISE(ABORT, 'full'); END",
  );
  database.close();

  expect(await cli("sync --days 3")).toBe(1);
  const results = await callEveryTool();

  expect(JSON.stringify(results)).toContain("internal_error");
  expect(JSON.stringify(results)).not.toMatch(HEALTH_VALUES);
  expectNothingLeaked();
});

it("keeps advice out of logs when reading it fails", async () => {
  const database = new Database(join(home, "stayhealthy.db"));
  database.exec("ALTER TABLE documents RENAME COLUMN text TO broken");
  database.close();

  const results = await callEveryTool();

  expect(JSON.stringify(results)).toContain("internal_error");
  expect(JSON.stringify(results)).not.toContain("marker-text");
  expectNothingLeaked();
});
