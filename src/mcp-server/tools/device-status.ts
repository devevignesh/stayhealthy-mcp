import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { healthFailure } from "../errors.js";
import { runPersonalDataTool } from "../personal-data-tool.js";
import type { ServerDeps } from "../server.js";

const outputSchema = z.object({
  devices: z.array(
    z.object({
      name: z.string(),
      type: z.string(),
      last_sync_time: z
        .string()
        .nullable()
        .describe("UTC. Null if the device has not synced yet."),
    }),
  ),
});

export function registerDeviceStatus(
  server: McpServer,
  deps: ServerDeps,
): void {
  server.registerTool(
    "get_device_status",
    {
      title: "Device status",
      description:
        "Lists the devices paired with the user's Google Health account and when each last synced. A phone can appear as well as a wearable. Data recorded after the last sync is not available yet.",
      outputSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    () =>
      runPersonalDataTool("get_device_status", deps, async () => {
        const result = await deps.connector.getDeviceStatus();
        if (!result.ok)
          return { ok: false, error: healthFailure(result.error) };
        const value: z.infer<typeof outputSchema> = {
          devices: result.value.map(({ name, type, lastSyncTime }) => ({
            name,
            type,
            last_sync_time: lastSyncTime,
          })),
        };
        const lines = value.devices.map(
          (d) => `${d.name}: last synced ${d.last_sync_time ?? "never"}`,
        );
        return {
          ok: true,
          value,
          text: lines.join("\n") || "No paired devices.",
        };
      }),
  );
}
