import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { expect, it } from "vitest";
import type { AdviceBase } from "../../src/advice-kb/index.js";
import type { GoalEngine } from "../../src/goal-engine/index.js";
import type { HealthConnector } from "../../src/health-connector/index.js";
import { createServer } from "../../src/mcp-server/server.js";

// AI clients depend on this. Update the snapshot only for an intended change.
it("keeps the tools' names, schemas and annotations", async () => {
  const server = createServer({
    // Listing tools never uses these.
    connector: {} as HealthConnector,
    advice: {} as AdviceBase,
    goals: {} as GoalEngine,
    log: () => {},
    now: () => new Date(),
  });
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const { tools } = await client.listTools();
  await client.close();

  expect(tools.map((tool) => tool.name)).toEqual([
    "get_connection_status",
    "get_device_status",
    "get_activity_summary",
    "get_sleep_summary",
    "list_advice_sources",
    "search_health_advice",
    "get_advice",
    "assess_walking",
    "create_goal_proposal",
    "list_goals",
    "get_goal_progress",
  ]);
  expect(tools).toMatchSnapshot();
});
