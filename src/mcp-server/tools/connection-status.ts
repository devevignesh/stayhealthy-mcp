import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { ConnectionStatus } from "../../health-connector/index.js";
import { cliCommand } from "../../shared/project.js";
import type { ServerDeps } from "../server.js";
import { runTool } from "../tool.js";

const outputSchema = z.object({
  google_connected: z
    .boolean()
    .describe("A Google sign-in is saved. It may still have expired."),
  missing_permissions: z.array(z.enum(["activity", "sleep", "devices"])),
  ai_consent: z
    .boolean()
    .describe("The user allows AI clients to read their health summaries."),
  next_step: z.string().nullable().describe("What the user should do next."),
});

export function registerConnectionStatus(
  server: McpServer,
  { connector, log }: ServerDeps,
): void {
  server.registerTool(
    "get_connection_status",
    {
      title: "Connection status",
      description:
        "Checks whether StayHealthy is set up. Returns no health data. If next_step is set, give the user that command to run in their own terminal. Do not run it for them: sign-in and consent are theirs to give.",
      outputSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () =>
      runTool("get_connection_status", log, async () => {
        const status = await connector.getConnectionStatus();
        const next = nextStep(status);
        const value: z.infer<typeof outputSchema> = {
          google_connected: status.googleConnected,
          missing_permissions: status.missingFeatures,
          ai_consent: status.aiConsent,
          next_step: next,
        };
        return { ok: true, value, text: next ?? "StayHealthy is ready." };
      }),
  );
}

function nextStep(status: ConnectionStatus): string | null {
  if (!status.googleConnected) {
    return `Sign in to Google Health: ${cliCommand("auth google")}`;
  }
  if (!status.aiConsent) {
    return `Allow AI access to health summaries: ${cliCommand("consent ai grant")}`;
  }
  if (status.missingFeatures.length > 0) {
    return `To add ${status.missingFeatures.join(", ")} data, sign in again and allow it: ${cliCommand("auth google")}`;
  }
  return null;
}
