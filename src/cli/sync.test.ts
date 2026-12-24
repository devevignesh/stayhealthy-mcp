import { expect, it } from "vitest";
import { err, ok } from "../shared/result.js";
import type { CliIo } from "./io.js";
import { runSync, type SyncDeps } from "./sync.js";

async function sync(
  args: string[],
  steps: Awaited<ReturnType<SyncDeps["sync"]>>["steps"] = ok([]),
) {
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
      return { steps };
    },
  });
  return { code, out: out.join("\n"), err: errors.join("\n"), requested };
}

it("prints every day with its status", async () => {
  const { code, out, requested } = await sync(
    ["--days", "4"],
    ok([
      { date: "2026-12-21", status: "not_worn" },
      { date: "2026-12-22", status: "not_synced" },
      { date: "2026-12-23", status: "recorded", steps: 0 },
      { date: "2026-12-24", status: "in_progress", steps: 1234 },
    ]),
  );
  expect(code).toBe(0);
  expect(requested).toEqual([4]);
  expect(out).toContain("2026-12-21  not worn");
  expect(out).toContain("2026-12-22  not synced");
  expect(out).toContain("2026-12-23  0 steps");
  expect(out).toContain("2026-12-24  1234 steps (so far)");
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

it("explains a failure", async () => {
  const { code, err: text } = await sync([], err("reauth_required"));
  expect(code).toBe(1);
  expect(text).toContain("auth google");
});
