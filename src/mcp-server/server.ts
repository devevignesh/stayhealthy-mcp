import { McpServer } from "@modelcontextprotocol/server";
import type { HealthConnector } from "../health-connector/index.js";
import type { LogEntry } from "./tool.js";
import { registerConnectionStatus } from "./tools/connection-status.js";

export interface ServerDeps {
  connector: HealthConnector;
  log(entry: LogEntry): void;
}

export function createServer(deps: ServerDeps): McpServer {
  const server = new McpServer({ name: "stayhealthy", version: "0.1.0" });
  registerConnectionStatus(server, deps);
  return server;
}
