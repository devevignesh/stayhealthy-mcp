import { randomUUID } from "node:crypto";
import type { CallToolResult } from "@modelcontextprotocol/server";
import { SetupError } from "../shared/setup-error.js";

export interface LogEntry {
  tool: string;
  ms: number;
  result: string;
  reference?: string;
  error?: string;
}

/** Writes to stderr, because stdout carries the MCP protocol. */
export const logToStderr = (entry: LogEntry): void => {
  console.error(JSON.stringify(entry));
};

export interface ToolFailure {
  code: string;
  message: string;
  next_step: string;
}

export type ToolOutcome =
  | { ok: true; value: Record<string, unknown>; text: string }
  | { ok: false; error: ToolFailure };

/** Runs a tool, logs only its name, time and result code, and hides crashes. */
export async function runTool(
  tool: string,
  log: (entry: LogEntry) => void,
  handler: () => Promise<ToolOutcome>,
): Promise<CallToolResult> {
  const startedAt = performance.now();
  const finish = (result: string, extra: Partial<LogEntry> = {}) =>
    log({
      tool,
      ms: Math.round(performance.now() - startedAt),
      result,
      ...extra,
    });
  try {
    const outcome = await handler();
    finish(outcome.ok ? "ok" : outcome.error.code);
    return outcome.ok
      ? {
          content: [{ type: "text", text: outcome.text }],
          structuredContent: outcome.value,
        }
      : failed(outcome.error);
  } catch (error) {
    if (error instanceof SetupError) {
      finish("setup_error");
      return failed({
        code: "setup_error",
        message: error.message,
        next_step: "Fix this on the Mac running StayHealthy, then try again.",
      });
    }
    const reference = randomUUID();
    finish("internal_error", { reference, error: describe(error) });
    return failed({
      code: "internal_error",
      message: `Something went wrong in StayHealthy. Log reference: ${reference}`,
      next_step: "Try again. If it keeps failing, check the server log.",
    });
  }
}

function failed(error: ToolFailure): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(error) }],
    structuredContent: { ...error },
  };
}

/** Error messages can quote health values, so only the type and place are kept. */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  const place = error.stack
    ?.split("\n")
    .find((line) => /^\s+at .*:\d+:\d+\)?$/.test(line))
    ?.trim();
  return place ? `${error.name} ${place}` : error.name;
}
