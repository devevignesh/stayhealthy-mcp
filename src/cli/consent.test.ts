import { describe, expect, it } from "vitest";
import { runConsent } from "./consent.js";
import type { CliIo } from "./io.js";

function setup(options: { answer?: string; interactive?: boolean } = {}) {
  const lines: string[] = [];
  let granted = false;
  const io: CliIo = {
    interactive: options.interactive ?? true,
    out: (text) => lines.push(text),
    err: (text) => lines.push(text),
    ask: async () => options.answer ?? "yes",
  };
  const consent = {
    hasAiConsent: () => granted,
    grantAi: () => {
      granted = true;
    },
    revokeAi: () => {
      granted = false;
    },
  };
  return { io, consent, text: () => lines.join("\n") };
}

describe("cli consent ai", () => {
  it("explains what is shared, then grants after yes", async () => {
    const t = setup();
    expect(await runConsent(["ai", "grant"], t.io, t.consent)).toBe(0);
    expect(t.text()).toContain("AI client");
    expect(t.consent.hasAiConsent()).toBe(true);
  });

  it.each(["", "y", "no"])("does not grant on %j", async (answer) => {
    const t = setup({ answer });
    expect(await runConsent(["ai", "grant"], t.io, t.consent)).toBe(1);
    expect(t.consent.hasAiConsent()).toBe(false);
  });

  it("cannot be granted without an interactive terminal", async () => {
    const t = setup({ interactive: false });
    expect(await runConsent(["ai", "grant"], t.io, t.consent)).toBe(1);
    expect(t.consent.hasAiConsent()).toBe(false);
  });

  it("revokes and reports status without a terminal", async () => {
    const t = setup({ interactive: false });
    t.consent.grantAi();
    await runConsent(["ai", "status"], t.io, t.consent);
    expect(await runConsent(["ai", "revoke"], t.io, t.consent)).toBe(0);
    await runConsent(["ai", "status"], t.io, t.consent);
    expect(t.text()).toMatch(/AI access is on[\s\S]*AI access is off/);
    expect(t.consent.hasAiConsent()).toBe(false);
  });

  it.each([[[]], [["ai"]], [["ai", "maybe"]], [["x", "grant"]]])(
    "shows usage for %j",
    async (args) => {
      const t = setup();
      expect(await runConsent(args, t.io, t.consent)).toBe(1);
      expect(t.text()).toContain("Usage:");
    },
  );
});
