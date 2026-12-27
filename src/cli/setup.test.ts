import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { HealthError } from "../health-connector/index.js";
import { err, ok } from "../shared/result.js";
import type { ClientFile } from "./google-client.js";
import {
  enableApiUrl,
  PERSONAL_CLIENT_URL,
  runSetup,
  type SetupDeps,
} from "./setup.js";

const CLIENT = { clientId: "id", clientSecret: "marker-secret" };
const FILE: ClientFile = {
  path: "/d/client_secret.json",
  client: CLIENT,
  projectId: "my-project",
};
const SERIES = { asOf: "2026-12-26T00:00:00.000Z", stale: false };

function setup(
  options: {
    answers?: string[];
    interactive?: boolean;
    connected?: boolean;
    consent?: boolean;
    grants?: boolean;
    syncErrors?: HealthError[];
    saved?: boolean;
    earlier?: boolean;
    /** Polls before the download appears. */
    arrivesAfter?: number;
    signInCode?: number;
    mcpCode?: number;
  } = {},
) {
  const lines: string[] = [];
  const opened: string[] = [];
  const events: string[] = [];
  const answers = [...(options.answers ?? [])];
  const syncErrors = [...(options.syncErrors ?? [])];
  let polls = 0;
  const io = {
    interactive: options.interactive ?? true,
    out: (text: string) => void lines.push(text),
    err: (text: string) => void lines.push(text),
    ask: async (question: string) => {
      lines.push(question);
      return answers.shift() ?? "";
    },
  };
  const deps: SetupDeps = {
    connector: {
      getConnectionStatus: async () => ({
        googleConnected: options.connected ?? false,
        missingFeatures: [],
        aiConsent: false,
      }),
      hasAiConsent: () => options.consent ?? false,
      sync: async () => {
        events.push("sync");
        const error = syncErrors.shift();
        if (error) {
          return {
            steps: err(error),
            activeMinutes: err(error),
            sleep: err(error),
          };
        }
        return {
          steps: ok({
            ...SERIES,
            days: [
              { date: "2026-12-24", status: "recorded", steps: 98765 },
              { date: "2026-12-25", status: "not_worn" },
              { date: "2026-12-26", status: "in_progress" },
            ],
          }),
          activeMinutes: ok({ ...SERIES, days: [] }),
          sleep: ok({ ...SERIES, days: [] }),
        };
      },
    },
    savedClient: async () => (options.saved ? CLIENT : null),
    downloads: {
      versions: () => new Set(),
      newest: (ignore) => {
        if (ignore === undefined) return options.earlier ? FILE : null;
        return polls++ >= (options.arrivesAfter ?? 0) ? FILE : null;
      },
    },
    openBrowser: async (url) => {
      opened.push(url);
      throw new Error("no browser");
    },
    signIn: async (client) => {
      expect(client).toEqual(CLIENT);
      events.push("sign-in");
      return options.signInCode ?? 0;
    },
    grantConsent: async () => {
      events.push("consent");
      return (options.grants ?? true) ? 0 : 1;
    },
    installMcp: async () => {
      events.push("mcp");
      return options.mcpCode ?? 0;
    },
    wait: async () => {},
    folder: "/",
  };
  return {
    run: (...args: string[]) => runSetup(args, io, deps),
    events,
    opened,
    text: () => lines.join("\n"),
  };
}

describe("cli setup", () => {
  it("goes from nothing to a connected AI app", async () => {
    const t = setup({ answers: ["yes"], arrivesAfter: 3 });

    expect(await t.run()).toBe(0);
    expect(t.opened).toEqual([PERSONAL_CLIENT_URL, enableApiUrl("my-project")]);
    expect(t.events).toEqual(["sign-in", "sync", "consent", "mcp"]);
    expect(t.text()).toContain("Steps: 1 days with data");
    expect(t.text()).toContain("Setup is done.");
    expect(t.text()).not.toContain("marker-secret");
    expect(t.text()).not.toContain("98765");
  });

  it("skips what is already done", async () => {
    const t = setup({ connected: true, consent: true });
    expect(await t.run()).toBe(0);
    expect(t.opened).toEqual([]);
    expect(t.events).toEqual(["sync", "mcp"]);
  });

  it("signs in again with the saved client when the sign-in has expired", async () => {
    const t = setup({
      connected: true,
      saved: true,
      syncErrors: ["reauth_required"],
    });
    expect(await t.run()).toBe(0);
    expect(t.opened).toEqual([]);
    expect(t.events).toEqual(["sync", "sign-in", "sync", "consent", "mcp"]);
  });

  it("uses an earlier download only if the user agrees", async () => {
    const used = setup({ earlier: true, answers: ["yes", "yes"] });
    expect(await used.run()).toBe(0);
    expect(used.text()).toContain("Its project: my-project");
    expect(used.opened).toEqual([enableApiUrl("my-project")]);

    const declined = setup({ earlier: true, answers: ["no", "yes"] });
    expect(await declined.run()).toBe(0);
    expect(declined.opened[0]).toBe(PERSONAL_CLIENT_URL);
  });

  it("takes a client file by path, even when already connected", async () => {
    const folder = mkdtempSync(join(tmpdir(), "stayhealthy-setup-"));
    const path = join(folder, "client.json");
    writeFileSync(
      path,
      JSON.stringify({
        installed: { client_id: "id", client_secret: "marker-secret" },
      }),
    );
    const t = setup({ connected: true, answers: ["yes"] });
    expect(await t.run("--client-file", path)).toBe(0);
    expect(t.opened).toEqual([enableApiUrl(null)]);
    expect(t.events[0]).toBe("sign-in");
    rmSync(folder, { recursive: true });
  });

  it.each([
    ["the API is not enabled", { answers: ["no"] }, []],
    ["sign-in fails", { answers: ["yes"], signInCode: 1 }, ["sign-in"]],
    ["no file arrives", { arrivesAfter: Number.POSITIVE_INFINITY }, []],
  ])("stops and says how to continue when %s", async (_, options, events) => {
    const t = setup(options);
    expect(await t.run()).toBe(1);
    expect(t.events).toEqual(events);
    expect(t.text()).toContain("To continue, run: npm run setup");
  });

  it("still connects Claude when the user keeps health data private", async () => {
    const t = setup({ connected: true, grants: false });
    expect(await t.run()).toBe(0);
    expect(t.events).toContain("mcp");
    expect(t.text()).toContain("cannot read your health data");
  });

  it("does not claim success when no AI app was connected", async () => {
    const t = setup({ connected: true, mcpCode: 1 });
    expect(await t.run()).toBe(1);
    expect(t.text()).not.toContain("Setup is done");
  });

  it("does nothing without a terminal or with unknown arguments", async () => {
    const quiet = setup({ interactive: false });
    expect(await quiet.run()).toBe(1);
    const wrong = setup();
    expect(await wrong.run("--client-file")).toBe(1);
    expect([...quiet.events, ...wrong.events]).toEqual([]);
  });
});
