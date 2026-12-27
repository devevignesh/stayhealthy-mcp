import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addToConfig, findMcpClients } from "./mcp-clients.js";

const ENTRY = { command: "/node", args: ["/server.js"] };
let folder: string;
let file: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "stayhealthy-clients-"));
  file = join(folder, "config.json");
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const read = (path = file) => JSON.parse(readFileSync(path, "utf8"));

describe("addToConfig", () => {
  it("creates a private file, with its folder, when there is none", () => {
    const path = join(folder, "Claude/config.json");
    addToConfig(path, ENTRY);
    expect(read(path)).toEqual({ mcpServers: { stayhealthy: ENTRY } });
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it("keeps other settings, replaces an old entry and leaves a backup", () => {
    const before = {
      theme: "dark",
      mcpServers: { other: { command: "x" }, stayhealthy: { command: "old" } },
    };
    writeFileSync(file, JSON.stringify(before), { mode: 0o640 });
    addToConfig(file, ENTRY);

    expect(read()).toEqual({
      theme: "dark",
      mcpServers: { other: { command: "x" }, stayhealthy: ENTRY },
    });
    expect(read(`${file}.stayhealthy-backup`)).toEqual(before);
    expect(statSync(file).mode & 0o777).toBe(0o640);
    expect(readdirSync(folder)).toHaveLength(2);
  });

  it("accepts an empty file", () => {
    writeFileSync(file, "\n");
    addToConfig(file, ENTRY);
    expect(read().mcpServers.stayhealthy).toEqual(ENTRY);
  });

  it.each(["{ broken", "[]", '{"mcpServers": []}'])(
    "does not touch a file it cannot understand: %s",
    (text) => {
      writeFileSync(file, text);
      expect(() => addToConfig(file, ENTRY)).toThrow("was not changed");
      expect(readFileSync(file, "utf8")).toBe(text);
    },
  );

  it("follows a link instead of replacing it", () => {
    const real = join(folder, "real.json");
    writeFileSync(real, "{}");
    symlinkSync(real, file);
    addToConfig(file, ENTRY);
    expect(lstatSync(file).isSymbolicLink()).toBe(true);
    expect(read(real).mcpServers.stayhealthy).toEqual(ENTRY);
  });
});

describe("findMcpClients", () => {
  const find = (run: (command: string, args: string[]) => Promise<unknown>) =>
    findMcpClients({ home: folder, applications: join(folder, "Apps"), run });
  const missing = async () => {
    throw new Error("ENOENT");
  };

  it("finds nothing on a Mac without Claude", async () => {
    expect(await find(missing)).toEqual([]);
  });

  it("finds Claude Desktop before its first start", async () => {
    mkdirSync(join(folder, "Apps/Claude.app"), { recursive: true });
    const [desktop, ...others] = await find(missing);
    expect(others).toEqual([]);
    await desktop?.connect(ENTRY);
    expect(
      read(
        join(
          folder,
          "Library/Application Support/Claude/claude_desktop_config.json",
        ),
      ).mcpServers.stayhealthy,
    ).toEqual(ENTRY);
  });

  it("adds the server for every Claude Code project, even without an old entry", async () => {
    const calls: string[][] = [];
    const [code] = await find(async (_, args) => {
      calls.push(args);
      if (args[1] === "remove") throw new Error("none");
    });
    await code?.connect(ENTRY);
    expect(calls.at(-1)).toEqual([
      "mcp",
      "add-json",
      "--scope",
      "user",
      "stayhealthy",
      JSON.stringify({ type: "stdio", ...ENTRY }),
    ]);
  });

  it("gives the command when Claude Code refuses", async () => {
    const [code] = await find(async (_, args) => {
      if (args[0] === "mcp") throw new Error("refused");
    });
    await expect(code?.connect(ENTRY)).rejects.toThrow("claude mcp add-json");
  });
});
