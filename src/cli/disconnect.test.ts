import { describe, expect, it } from "vitest";
import type { Disconnection } from "../health-connector/index.js";
import { runDisconnect } from "./disconnect.js";

const LINK = "https://myaccount.google.com/connections";

async function run(
  args: string[],
  options: {
    answer?: string;
    interactive?: boolean;
    result?: Disconnection;
  } = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  const calls: boolean[] = [];
  const code = await runDisconnect(
    args,
    {
      interactive: options.interactive ?? true,
      ask: async () => options.answer ?? "",
      out: (text) => out.push(text),
      err: (text) => err.push(text),
    },
    async ({ revoke }) => {
      calls.push(revoke);
      return (
        options.result ?? {
          wasConnected: true,
          dataDeleted: true,
          revocation: "not_requested",
        }
      );
    },
  );
  return { code, calls, out: out.join("\n"), err: err.join("\n") };
}

describe("disconnect google", () => {
  it("disconnects locally and says Google's permission remains", async () => {
    const { code, calls, out } = await run(["google"]);
    expect(code).toBe(0);
    expect(calls).toEqual([false]);
    expect(out).toMatch(/deleted from this Mac/);
    expect(out).toContain(LINK);
    expect(out).toContain("walking goals are kept");
  });

  it("succeeds when already disconnected", async () => {
    const { code, out } = await run(["google"], {
      result: {
        wasConnected: false,
        dataDeleted: true,
        revocation: "not_requested",
      },
    });
    expect(code).toBe(0);
    expect(out).toContain("was not connected");
  });

  it("warns about other apps before revoking", async () => {
    const { code, calls, out } = await run(["google", "--revoke"], {
      answer: "yes",
      result: { wasConnected: true, dataDeleted: true, revocation: "done" },
    });
    expect(code).toBe(0);
    expect(calls).toEqual([true]);
    expect(out).toContain("Other apps that use the same Google Cloud project");
    expect(out).toContain("Google access is revoked");
  });

  it.each([
    [{ answer: "no" }],
    [{ answer: "" }],
    [{ answer: "yes", interactive: false }],
  ])("changes nothing without a typed yes: %o", async (options) => {
    const { code, calls } = await run(["google", "--revoke"], options);
    expect(code).toBe(1);
    expect(calls).toEqual([]);
  });

  it("fails with the link when Google did not revoke", async () => {
    const { code, out, err } = await run(["google", "--revoke"], {
      answer: "yes",
      result: { wasConnected: true, dataDeleted: true, revocation: "failed" },
    });
    expect(code).toBe(1);
    expect(out).toMatch(/deleted from this Mac/);
    expect(err).toContain(LINK);
  });

  it("fails and explains when health data could not be deleted", async () => {
    const { code, out, err } = await run(["google"], {
      result: {
        wasConnected: true,
        dataDeleted: false,
        revocation: "not_requested",
      },
    });
    expect(code).toBe(1);
    expect(out).not.toMatch(/deleted from this Mac/);
    expect(err).toMatch(/run this command again/);
  });

  it.each([[[]], [["x"]], [["google", "--x"]], [["google", "--revoke", "x"]]])(
    "rejects %j",
    async (args) => {
      const { code, calls, err } = await run(args);
      expect(code).toBe(1);
      expect(calls).toEqual([]);
      expect(err).toContain("Usage");
    },
  );
});
