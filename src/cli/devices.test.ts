import { expect, it } from "vitest";
import { err, ok } from "../shared/result.js";
import { type DevicesDeps, runDevices } from "./devices.js";
import type { CliIo } from "./io.js";

async function devices(
  args: string[],
  result: Awaited<ReturnType<DevicesDeps["getDeviceStatus"]>>,
) {
  const out: string[] = [];
  const errors: string[] = [];
  const io: CliIo = {
    interactive: false,
    out: (text) => out.push(text),
    err: (text) => errors.push(text),
    ask: async () => "",
  };
  const code = await runDevices(args, io, {
    getDeviceStatus: async () => result,
  });
  return { code, out: out.join("\n"), err: errors.join("\n") };
}

it("lists each device with its last sync in local time", async () => {
  const lastSyncTime = "2026-12-24T09:30:00.000Z";
  const { code, out } = await devices(
    [],
    ok([
      { name: "Fitbit Air", type: "TRACKER", lastSyncTime },
      { name: "Aria", type: "SCALE", lastSyncTime: null },
    ]),
  );
  expect(code).toBe(0);
  expect(out).toBe(
    `Fitbit Air (tracker): last synced ${new Date(lastSyncTime).toLocaleString()}\nAria (scale): not synced yet`,
  );
});

it("says when nothing is paired", async () => {
  const { code, out } = await devices([], ok([]));
  expect(code).toBe(0);
  expect(out).toContain("No paired devices");
});

it("explains a failure and what to do", async () => {
  const { code, err: text } = await devices([], err("reauth_required"));
  expect(code).toBe(1);
  expect(text).toContain("expired");
  expect(text).toContain("auth google");
});

it("shows usage for extra arguments", async () => {
  const { code, err: text } = await devices(["x"], ok([]));
  expect(code).toBe(1);
  expect(text).toContain("Usage:");
});
