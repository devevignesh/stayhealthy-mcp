import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../db/connection.js";
import { createConsentLog } from "../health-connector/index.js";
import { SECRETS, type SecretStore } from "../shared/secrets.js";
import { SetupError } from "../shared/setup-error.js";
import { runData } from "./data.js";

let root: string;
let directory: string;
let values: Map<string, string>;
let secrets: SecretStore;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "stayhealthy-data-"));
  directory = join(root, "data");
  values = new Map(Object.keys(SECRETS).map((name) => [name, "secret-marker"]));
  secrets = {
    get: async (name) => values.get(name) ?? null,
    set: async () => {},
    delete: async (name) => values.delete(name),
  };
});
afterEach(() => {
  rmSync(root, { recursive: true });
});

const createData = () => openDatabase(directory).$client.close();

async function run(
  options: {
    args?: string[];
    answer?: string;
    interactive?: boolean;
    onAsk?: () => void;
  } = {},
) {
  const lines: string[] = [];
  let asked = "";
  const code = await runData(
    options.args ?? ["delete-all"],
    {
      interactive: options.interactive ?? true,
      out: (text) => lines.push(text),
      err: (text) => lines.push(text),
      ask: async () => {
        asked = lines.join("\n");
        options.onAsk?.();
        return options.answer ?? "delete";
      },
    },
    { directory, secrets },
  ).catch((error: unknown) => {
    // The CLI turns this error into its message and exit code 1.
    if (!(error instanceof SetupError)) throw error;
    lines.push(error.message);
    return 1;
  });
  return { code, asked, text: lines.join("\n") };
}

describe("data delete-all", () => {
  it("lists everything, then deletes the Keychain entries and folder", async () => {
    createData();
    const { code, asked, text } = await run();

    expect(code).toBe(0);
    expect(asked).toContain(directory);
    for (const label of Object.values(SECRETS)) expect(asked).toContain(label);
    expect(text).not.toContain("secret-marker");
    expect(values.size).toBe(0);
    expect(existsSync(directory)).toBe(false);
  });

  it.each([
    [{ answer: "yes" }],
    [{ answer: "" }],
    [{ interactive: false }],
    [{ args: [] }],
    [{ args: ["delete-all", "now"] }],
  ])("deletes nothing for %o", async (options) => {
    createData();
    const { code } = await run(options);

    expect(code).toBe(1);
    expect(values.size).toBeGreaterThan(0);
    expect(existsSync(join(directory, "stayhealthy.db"))).toBe(true);
  });

  it.each([
    ["before", "file"],
    ["after", "file"],
    ["before", "folder"],
  ])(
    "refuses a folder with something else in it, added %s the question: %s",
    async (when, kind) => {
      createData();
      const other = join(directory, "other");
      const add = () =>
        kind === "file" ? writeFileSync(other, "mine") : mkdirSync(other);
      if (when === "before") add();
      const { code, text } = await run(when === "after" ? { onAsk: add } : {});

      expect(code).toBe(1);
      expect(text).toContain("other");
      expect(values.size).toBeGreaterThan(0);
      expect(readdirSync(directory).sort()).toEqual([
        "other",
        "stayhealthy.db",
      ]);
    },
  );

  it("refuses a link to a folder", async () => {
    const real = join(root, "real");
    openDatabase(real).$client.close();
    symlinkSync(real, directory);

    expect((await run()).code).toBe(1);
    expect(readdirSync(real)).toEqual(["stayhealthy.db"]);
    expect(values.size).toBeGreaterThan(0);
  });

  it("deletes the Keychain entries when there is no folder", async () => {
    const { code, asked } = await run();
    expect(code).toBe(0);
    expect(asked).toContain(`No health data was found in ${directory}`);
    expect(values.size).toBe(0);
    expect(existsSync(directory)).toBe(false);
  });

  it("says when there is nothing to delete, and leaves an empty folder", async () => {
    values.clear();
    mkdirSync(directory);
    const { code, asked, text } = await run();

    expect(code).toBe(0);
    expect(asked).toBe("");
    expect(text).toContain("Nothing to delete");
    expect(existsSync(directory)).toBe(true);
  });

  it("turns AI access off for a server that still has the file open", async () => {
    const server = openDatabase(directory);
    const consent = createConsentLog(server, () => new Date());
    consent.grantAi();

    expect((await run()).code).toBe(0);
    expect(consent.hasAiConsent()).toBe(false);
    expect(existsSync(directory)).toBe(false);
    server.$client.close();
  });

  it("deletes a damaged database", async () => {
    mkdirSync(directory);
    writeFileSync(join(directory, "stayhealthy.db"), "not a database");

    expect((await run()).code).toBe(0);
    expect(existsSync(directory)).toBe(false);
  });

  it("empties linked tables a later module may add", async () => {
    const server = openDatabase(directory);
    server.$client.exec(
      "CREATE TABLE parents (id INTEGER PRIMARY KEY); CREATE TABLE progress (goal REFERENCES parents(id)); INSERT INTO parents VALUES (1); INSERT INTO progress VALUES (1)",
    );

    expect((await run()).code).toBe(0);
    for (const table of ["parents", "progress"]) {
      expect(server.$client.prepare(`SELECT * FROM ${table}`).all()).toEqual(
        [],
      );
    }
    server.$client.close();
  });

  it("empties the search index, which has internal tables", async () => {
    const server = openDatabase(directory);
    server.$client.exec(
      "INSERT INTO documents_fts (rowid, title, text) VALUES (1, 'Walk', 'after meals')",
    );

    expect((await run()).code).toBe(0);
    expect(
      server.$client
        .prepare("SELECT rowid FROM documents_fts WHERE documents_fts MATCH ?")
        .all("meals"),
    ).toEqual([]);
    server.$client.close();
  });

  it("deletes nothing while another program locks the database", async () => {
    const other = openDatabase(directory);
    other.$client.exec("BEGIN IMMEDIATE");
    const { code, text } = await run();

    expect(code).toBe(1);
    expect(text).toMatch(/Quit Claude/);
    expect(values.size).toBeGreaterThan(0);
    expect(existsSync(join(directory, "stayhealthy.db"))).toBe(true);
    other.$client.close();
  }, 10_000);

  it("can be run again after the Keychain fails", async () => {
    createData();
    const { delete: remove } = secrets;
    secrets.delete = async () => {
      throw new Error("secret-marker");
    };
    const { code, text } = await run();

    expect(code).toBe(1);
    expect(text).toContain("Keychain could not be used");
    expect(text).not.toContain("secret-marker");
    secrets.delete = remove;
    expect((await run()).code).toBe(0);
    expect(values.size).toBe(0);
  });
});
