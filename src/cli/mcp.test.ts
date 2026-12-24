import { isAbsolute } from "node:path";
import { describe, expect, it } from "vitest";
import type { CliIo } from "./io.js";
import { runMcp } from "./mcp.js";

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    interactive: false,
    out: (text) => out.push(text),
    err: (text) => err.push(text),
    ask: async () => "",
  };
  return { io, out, err };
}

describe("cli mcp config", () => {
  it("prints only valid JSON with absolute paths on stdout", () => {
    const { io, out } = capture();

    expect(runMcp(["config"], io, {})).toBe(0);
    const { stayhealthy } = JSON.parse(out.join("\n")).mcpServers;
    expect(isAbsolute(stayhealthy.command)).toBe(true);
    expect(isAbsolute(stayhealthy.args[0])).toBe(true);
    expect(stayhealthy.args[0]).toMatch(/dist\/mcp-server\/index\.js$/);
    expect(stayhealthy.env).toBeUndefined();
  });

  it("keeps a custom data folder", () => {
    const { io, out } = capture();
    runMcp(["config"], io, { STAYHEALTHY_HOME: "/data/sh" });
    expect(JSON.parse(out.join("\n")).mcpServers.stayhealthy.env).toEqual({
      STAYHEALTHY_HOME: "/data/sh",
    });
  });

  it("shows usage for anything else", () => {
    const { io, err } = capture();
    expect(runMcp([], io, {})).toBe(1);
    expect(err.join("\n")).toContain("Usage:");
  });
});
