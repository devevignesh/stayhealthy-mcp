import { expect, it } from "vitest";
import { err, ok } from "../shared/result.js";
import type { CliIo } from "./io.js";
import { runSync, type SyncDeps } from "./sync.js";

type Synced = Awaited<ReturnType<SyncDeps["sync"]>>;

const series = <Day>(days: Day[]) =>
  ok({ days, asOf: "2026-12-24T12:00:00.000Z", stale: false });

const session = (minutesAsleep: number, nap = true) => ({
  start: "",
  end: "",
  minutesAsleep,
  nap,
});

async function sync(args: string[], results: Partial<Synced> = {}) {
  const out: string[] = [];
  const errors: string[] = [];
  const requested: number[] = [];
  const io: CliIo = {
    interactive: false,
    out: (text) => out.push(text),
    err: (text) => errors.push(text),
    ask: async () => "",
  };
  const code = await runSync(args, io, {
    async sync(days) {
      requested.push(days);
      return {
        steps: series([]),
        activeMinutes: series([]),
        sleep: series([]),
        ...results,
      };
    },
  });
  return { code, out: out.join("\n"), err: errors.join("\n"), requested };
}

it("prints every day with its status", async () => {
  const { code, out, requested } = await sync(["--days", "4"], {
    steps: series([
      { date: "2026-12-21", status: "not_worn" },
      { date: "2026-12-22", status: "not_synced" },
      { date: "2026-12-23", status: "recorded", steps: 0 },
      { date: "2026-12-24", status: "in_progress", steps: 1234 },
    ]),
    activeMinutes: series([
      {
        date: "2026-12-23",
        status: "recorded",
        light: 90,
        moderate: 20,
        vigorous: 5,
      },
      { date: "2026-12-24", status: "in_progress" },
    ]),
    sleep: series([
      { date: "2026-12-22", status: "no_record" },
      {
        date: "2026-12-23",
        status: "recorded",
        sessions: [session(425, false)],
      },
      {
        date: "2026-12-24",
        status: "recorded",
        sessions: [session(400, false), session(35)],
      },
      { date: "2026-12-25", status: "recorded", sessions: [session(35)] },
    ]),
  });
  expect(code).toBe(0);
  expect(requested).toEqual([4]);
  expect(out).toBe(`Steps
2026-12-21  not worn
2026-12-22  not synced
2026-12-23  0 steps
2026-12-24  1234 steps (so far)

Active minutes
2026-12-23  90 light, 20 moderate, 5 vigorous
2026-12-24  no data yet today

Sleep
2026-12-22  no record
2026-12-23  7 h 5 min
2026-12-24  6 h 40 min, naps 0 h 35 min
2026-12-25  no night sleep, naps 0 h 35 min`);
});

it("defaults to 30 days", async () => {
  expect((await sync([])).requested).toEqual([30]);
});

it.each([
  ["--days"],
  ["--days", "0"],
  ["--days", "91"],
  ["--days", "1.5"],
  ["x"],
])("rejects %s %s", async (...args) => {
  const { code, err: text, requested } = await sync(args.filter(Boolean));
  expect(code).toBe(1);
  expect(text).toContain("Usage:");
  expect(requested).toEqual([]);
});

it("explains a failure and still prints the data that synced", async () => {
  const {
    code,
    out,
    err: text,
  } = await sync([], {
    steps: err("reauth_required"),
    activeMinutes: series([{ date: "2026-12-22", status: "not_worn" }]),
  });
  expect(code).toBe(1);
  expect(text).toMatch(/^Steps: .*sign-in has expired[\s\S]*auth google/);
  expect(out).toContain("2026-12-22  not worn");
});
