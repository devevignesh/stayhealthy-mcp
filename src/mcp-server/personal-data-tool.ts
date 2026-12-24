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
  return runTool(tool, log, async () => {
    if (!connector.hasAiConsent()) return refused();
    const outcome = await handler();
    // The user may have revoked access or deleted the data in the meantime.
    return connector.hasAiConsent() ? outcome : refused();
  });
}

const refused = (): ToolOutcome => ({ ok: false, error: consentRequired() });
