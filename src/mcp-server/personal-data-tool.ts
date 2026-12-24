import type { CallToolResult } from "@modelcontextprotocol/server";
import { consentRequired } from "./errors.js";
import type { ServerDeps } from "./server.js";
import { runTool, type ToolOutcome } from "./tool.js";

/**
 * Runs a tool that returns the user's own data. Every such tool must use this,
 * because it checks consent before the handler can read anything.
 */
export function runPersonalDataTool(
  tool: string,
  { connector, log }: ServerDeps,
  handler: () => Promise<ToolOutcome>,
): Promise<CallToolResult> {
  return runTool(tool, log, async () =>
    connector.hasAiConsent()
      ? handler()
      : { ok: false, error: consentRequired() },
  );
}
