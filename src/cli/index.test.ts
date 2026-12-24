import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { run } from "./index.js";
import type { CliIo } from "./io.js";

function captureIo() {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    interactive: false,
    ask: async () => "",
    out: (text) => out.push(text),
    err: (text) => err.push(text),
  };
  return { io, out, err };
}

describe("cli", () => {
  it.each([["--help"], ["-h"]])("prints usage for %s", async (flag) => {
    const { io, out, err } = captureIo();

    expect(await run([flag], io)).toBe(0);
    expect(out.join("\n")).toContain("Usage: npm run cli -- <command>");
    expect(err).toEqual([]);
  });

  it("fails with usage on stderr when no command is given", async () => {
    const { io, out, err } = captureIo();

    expect(await run([], io)).toBe(1);
    expect(out).toEqual([]);
    expect(err.join("\n")).toContain("Usage:");
  });

  it("names an unknown command and fails", async () => {
    const { io, err } = captureIo();

    expect(await run(["nope"], io)).toBe(1);
    expect(err.join("\n")).toContain("Unknown command: nope");
  });

  it("sets the process exit code when run as a program", () => {
    const entry = fileURLToPath(new URL("./index.ts", import.meta.url));

    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", entry, "nope"],
      { encoding: "utf8" },
    );

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Unknown command: nope");
  });

  it("explains a setup problem without a stack trace", async () => {
    vi.stubEnv("STAYHEALTHY_HOME", "relative");
    const { io, err } = captureIo();

    expect(await run(["consent", "ai", "status"], io)).toBe(1);
    expect(err).toEqual(["STAYHEALTHY_HOME must be an absolute path."]);
    vi.unstubAllEnvs();
  });
});
