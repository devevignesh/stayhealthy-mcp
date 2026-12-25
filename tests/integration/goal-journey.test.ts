import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openAdviceBase } from "../../src/advice-kb/index.js";
import { run } from "../../src/cli/index.js";
import { type AppDatabase, openDatabase } from "../../src/db/connection.js";
import { openGoalEngine } from "../../src/goal-engine/index.js";
import type { HealthClient } from "../../src/health-connector/api/client.js";
import { createHealthConnector } from "../../src/health-connector/connector.js";
import { createConsentLog } from "../../src/health-connector/index.js";
import { createServer } from "../../src/mcp-server/server.js";
import type { LogEntry } from "../../src/mcp-server/tool.js";
import {
  addDays,
  dateParts,
  datesIn,
  lastDays,
  localDate,
} from "../../src/shared/dates.js";
import { ok } from "../../src/shared/result.js";

vi.mock("../../src/shared/secrets.js", async (original) => ({
  ...(await original<object>()),
  keychain: { get: async () => null },
}));

const QUOTE = "Aim for 8,000 steps a day";
const now = () => new Date();

let folder: string;
let db: AppDatabase;
let client: Client;
let logs: LogEntry[];
let output: string[];
/** Steps for a day, or null if the tracker was not worn. */
let stepsOn: (date: string) => number | null;

const google: HealthClient = {
  async request({ path, schema }) {
    if (path === "pairedDevices") {
      const device = { deviceType: "TRACKER", lastSyncTime: now() };
      const reply = JSON.stringify({ pairedDevices: [device] });
      return ok(schema.parse(JSON.parse(reply)));
    }
    if (path.includes("sleep")) return ok(schema.parse({ dataPoints: [] }));
    const rollupDataPoints = datesIn(lastDays(60, now())).flatMap((date) => {
      const steps = stepsOn(date);
      const civilStartTime = { date: dateParts(date) };
      return steps === null
        ? []
        : [{ civilStartTime, steps: { countSum: String(steps) } }];
    });
    return ok(schema.parse({ rollupDataPoints }));
  },
};

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 12) });
  folder = mkdtempSync(join(tmpdir(), "stayhealthy-journey-"));
  vi.stubEnv("STAYHEALTHY_HOME", join(folder, "data"));
  logs = [];
  output = [];
  stepsOn = () => 4000;
  db = openDatabase(join(folder, "data"));
  const connector = createHealthConnector({
    store: { load: async () => null },
    consent: createConsentLog(db, now),
    client: google,
    db,
    now,
  });
  const advice = openAdviceBase(db, now);
  const server = createServer({
    connector,
    advice,
    goals: openGoalEngine({ db, connector, advice, now }),
    log: (entry) => logs.push(entry),
    now,
  });
  client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
});
afterEach(async () => {
  await client.close();
  db.$client.close();
  rmSync(folder, { recursive: true });
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

/** Runs one command in the user's terminal, giving the answers in order. */
async function cli(command: string, ...answers: string[]): Promise<string> {
  output = [];
  const code = await run(command.split(" "), {
    interactive: true,
    ask: async () => answers.shift() ?? "",
    out: (text) => output.push(text),
    err: (text) => output.push(text),
  });
  expect(code, output.join("\n")).toBe(0);
  return output.join("\n");
}

const call = async (name: string, input: Record<string, unknown> = {}) =>
  (await client.callTool({ name, arguments: input })).structuredContent;

function passDays(days: number) {
  const { year, month, day } = dateParts(addDays(localDate(now()), days));
  vi.setSystemTime(new Date(year, month - 1, day, 12));
}

it("takes a goal from a file to its results", async () => {
  const file = join(folder, "walking.md");
  writeFileSync(file, `${QUOTE}, whatever your age.`);
  await cli(`source add file ${file}`);
  await cli("source ai-access walking on", "yes");
  await cli("consent ai grant", "yes");
  await cli("profile set", "1980", "", "no");

  expect(await call("assess_walking")).toMatchObject({
    baseline_steps: 4000,
    can_propose_goal: true,
  });
  const found = await call("search_health_advice", { text: "steps" });
  expect(found).toMatchObject({ items: [{ advice_id: "1" }] });
  const proposal = {
    advice_id: "1",
    target_steps: 8000,
    target_quote: QUOTE,
  };
  expect(await call("create_goal_proposal", proposal)).toMatchObject({
    goal: { status: "proposed", weekly_targets: [4500, 5000, 5500, 6000] },
  });
  expect(await call("get_goal_progress", { goal_id: "1" })).toMatchObject({
    code: "goal_not_approved",
  });
  expect(await cli("goals review", "approve")).toContain(QUOTE);
  expect(await call("list_goals", { status: "active" })).toMatchObject({
    goals: [{ start_date: "2026-12-25", end_date: "2027-01-21" }],
  });

  // One day without the tracker, and too few steps for the last two weeks.
  stepsOn = (date) => (date === "2026-12-26" ? null : 5000);
  passDays(8);
  expect(await call("get_goal_progress", { goal_id: "1" })).toMatchObject({
    met: 6,
    missed: 0,
    unknown: 1,
    weeks: [{ outcome: "met" }, { outcome: "in_progress" }, {}, {}],
  });

  // Every tool answers quickly from the cache.
  logs = [];
  const { tools } = await client.listTools();
  const inputs: Record<string, Record<string, unknown>> = {
    get_advice: { advice_id: "1" },
    create_goal_proposal: proposal,
    get_goal_progress: { goal_id: "1" },
  };
  for (const { name } of tools) await call(name, inputs[name]);
  expect(logs).toHaveLength(11);
  expect(logs.filter(({ ms }) => ms >= 500)).toEqual([]);

  // The goal outlives its source, but the quotes do not.
  expect(await cli("source remove walking", "remove")).toContain("1 (active)");
  passDays(21);
  expect(await call("get_goal_progress", { goal_id: "1" })).toMatchObject({
    goal: { status: "completed", advice_state: "deleted", advice: null },
    met: 13,
    missed: 14,
    unknown: 1,
    average_steps: 5000,
    weeks: [
      { outcome: "met" },
      { outcome: "met" },
      { outcome: "missed" },
      { outcome: "missed" },
    ],
  });
});
