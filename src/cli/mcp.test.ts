import { isAbsolute } from "node:path";
import { describe, expect, it } from "vitest";
import { SetupError } from "../shared/setup-error.js";
import type { CliIo } from "./io.js";
import { runMcp } from "./mcp.js";
import type { McpClient } from "./mcp-clients.js";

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
  it("prints only valid JSON with absolute paths on stdout", async () => {
    const { io, out } = capture();

    expect(await runMcp(["config"], io, {})).toBe(0);
    const { stayhealthy } = JSON.parse(out.join("\n")).mcpServers;
    expect(isAbsolute(stayhealthy.command)).toBe(true);
    expect(isAbsolute(stayhealthy.args[0])).toBe(true);
    expect(stayhealthy.args[0]).toMatch(/dist\/mcp-server\/index\.js$/);
    expect(stayhealthy.env).toBeUndefined();
  });

  it("keeps a custom data folder", async () => {
    const { io, out } = capture();
    await runMcp(["config"], io, { STAYHEALTHY_HOME: "/data/sh" });
    expect(JSON.parse(out.join("\n")).mcpServers.stayhealthy.env).toEqual({
      STAYHEALTHY_HOME: "/data/sh",
    });
  });

  it("shows usage for anything else", async () => {
    const { io, err } = capture();
    expect(await runMcp([], io, {})).toBe(1);
    expect(err.join("\n")).toContain("Usage:");
  });
});

describe("cli mcp install", () => {
  function setup(
    options: {
      answers?: string[];
      interactive?: boolean;
      built?: boolean;
      clients?: string[];
      fails?: string;
    } = {},
  ) {
    const { io, out, err } = capture();
    const answers = [...(options.answers ?? ["yes", "yes"])];
    const connected: string[] = [];
    const clients = (options.clients ?? ["Desktop", "Code"]).map(
      (name): McpClient => ({
        name,
        afterwards: `Restart ${name}.`,
        connect: async () => {
          if (name === options.fails) throw new SetupError("Not valid.");
          connected.push(name);
        },
      }),
    );
    const install = () =>
      runMcp(
        ["install"],
        {
          ...io,
          interactive: options.interactive ?? true,
          ask: async () => answers.shift() ?? "",
        },
        {},
        {
          findClients: async () => clients,
          isBuilt: () => options.built ?? true,
        },
      );
    return { install, connected, text: () => [...out, ...err].join("\n") };
  }

  it("adds the server to every app the user agrees to", async () => {
    const t = setup();
    expect(await t.install()).toBe(0);
    expect(t.connected).toEqual(["Desktop", "Code"]);
    expect(t.text()).toContain("Restart Desktop.");
  });

  it("leaves out an app the user declines", async () => {
    const t = setup({ answers: ["no", "yes"] });
    expect(await t.install()).toBe(0);
    expect(t.connected).toEqual(["Code"]);
  });

  it("still connects the other app when one fails, and reports failure", async () => {
    const t = setup({ fails: "Desktop" });
    expect(await t.install()).toBe(1);
    expect(t.connected).toEqual(["Code"]);
    expect(t.text()).toContain("Not valid.");
  });

  it.each([
    ["no terminal", { interactive: false }, "interactive terminal"],
    ["no build", { built: false }, "npm run build"],
    ["no apps", { clients: [] }, "were not found"],
    ["no consent", { answers: [] }, "was not changed"],
  ])("changes nothing with %s", async (_, options, message) => {
    const t = setup(options);
    expect(await t.install()).toBe(1);
    expect(t.connected).toEqual([]);
    expect(t.text()).toContain(message);
  });
});
