import { McpServer } from "@modelcontextprotocol/server";
import type { AdviceBase } from "../advice-kb/index.js";
import type { HealthConnector } from "../health-connector/index.js";
import type { LogEntry } from "./tool.js";
import { registerActivitySummary } from "./tools/activity-summary.js";
import { registerAdviceTools } from "./tools/advice.js";
import { registerConnectionStatus } from "./tools/connection-status.js";
import { registerDeviceStatus } from "./tools/device-status.js";
import { registerSleepSummary } from "./tools/sleep-summary.js";

export interface ServerDeps {
  connector: HealthConnector;
  advice: AdviceBase;
  log(entry: LogEntry): void;
  now(): Date;
}

export function createServer(deps: ServerDeps): McpServer {
  const server = new McpServer({ name: "stayhealthy", version: "0.1.0" });
  registerConnectionStatus(server, deps);
  registerDeviceStatus(server, deps);
  registerActivitySummary(server, deps);
  registerSleepSummary(server, deps);
  registerAdviceTools(server, deps);
  return server;
}
