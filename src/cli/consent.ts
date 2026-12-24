import { AI_CONSENT, type ConsentLog } from "../health-connector/index.js";
import type { CliIo } from "./io.js";

export async function runConsent(
  args: readonly string[],
  io: CliIo,
  consent: Pick<ConsentLog, "hasAiConsent" | "grantAi" | "revokeAi">,
): Promise<number> {
  const [kind, action, ...rest] = args;
  if (kind === "ai" && rest.length === 0) {
    if (action === "grant") return grant(io, consent);
    if (action === "revoke") {
      consent.revokeAi();
      io.out("AI access is off. The next request will be refused.");
      return 0;
    }
    if (action === "status") {
      io.out(`AI access is ${consent.hasAiConsent() ? "on" : "off"}.`);
      return 0;
    }
  }
  io.err("Usage: npm run cli -- consent ai <grant|revoke|status>");
  return 1;
}

async function grant(
  io: CliIo,
  consent: Pick<ConsentLog, "grantAi">,
): Promise<number> {
  if (!io.interactive) {
    io.err("Granting access needs an interactive terminal.");
    return 1;
  }
  io.out(AI_CONSENT.text);
  if ((await io.ask("\nType yes to allow this: ")).trim() !== "yes") {
    io.err("Nothing changed.");
    return 1;
  }
  consent.grantAi();
  io.out("AI access is on. Turn it off with: npm run cli -- consent ai revoke");
  return 0;
}
