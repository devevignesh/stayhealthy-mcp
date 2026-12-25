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
  profile_complete: z
    .boolean()
    .describe(
      "The user has answered the questions that walking goals need. If not, and they want a goal, they can run the profile set command.",
    ),
  advice: z.object({
    enabled_sources: z.int(),
    readable_sources: z
      .int()
      .describe("Enabled sources the user has opened to AI clients."),
  }),
  next_step: z.string().nullable().describe("What the user should do next."),
});

export function registerConnectionStatus(
  server: McpServer,
  { connector, advice, goals, log }: ServerDeps,
): void {
  server.registerTool(
    "get_connection_status",
    {
      title: "Connection status",
      description:
        "Checks whether StayHealthy is set up. Returns no health data or source names. A health tracker and advice sources are both optional, and each works without the other. If next_step is set, give the user that command to run in their own terminal. Do not run it for them: sign-in and consent are theirs to give.",
      outputSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () =>
      runTool("get_connection_status", log, async () => {
        const status = await connector.getConnectionStatus();
        const sources = advice.countSources();
        const next = nextStep(status, sources);
        const value: z.infer<typeof outputSchema> = {
          google_connected: status.googleConnected,
          missing_permissions: status.missingFeatures,
          ai_consent: status.aiConsent,
          profile_complete: goals.isProfileComplete(),
          advice: {
            enabled_sources: sources.enabled,
            readable_sources: sources.readable,
          },
          next_step: next,
        };
        const ready = status.googleConnected
          ? "StayHealthy is ready."
          : "Advice sources are ready. Connecting a health tracker is optional.";
        return { ok: true, value, text: next ?? ready };
      }),
  );
}

function nextStep(
  status: ConnectionStatus,
  sources: { enabled: number; readable: number },
): string | null {
  if (!status.googleConnected) {
    if (sources.readable > 0) return null;
    return sources.enabled > 0
      ? `Allow AI access to an advice source: ${cliCommand("source ai-access <name> on")}`
      : `Do either or both. Sign in to Google Health: ${cliCommand("auth google")} Add an advice file: ${cliCommand("source add file <path>")}`;
  }
  if (!status.aiConsent) {
    return `Allow AI access to health summaries: ${cliCommand("consent ai grant")}`;
  }
  if (status.missingFeatures.length > 0) {
    return `To add ${status.missingFeatures.join(", ")} data, sign in again and allow it: ${cliCommand("auth google")}`;
  }
  return null;
}
