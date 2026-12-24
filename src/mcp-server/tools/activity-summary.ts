import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type {
  DailyActiveMinutes,
  DailySteps,
} from "../../health-connector/index.js";
import { lastDays } from "../../shared/dates.js";
import { healthFailure } from "../errors.js";
import { runPersonalDataTool } from "../personal-data-tool.js";
import type { ServerDeps } from "../server.js";

const LIMITATIONS =
  "Wearing the device for only part of a day cannot be detected, so such a day counts as recorded and lowers the average. The latest recorded day can still rise after the next device sync.";

const dayFields = {
  date: z.string().describe("Local calendar day, YYYY-MM-DD."),
  status: z
    .enum(["recorded", "in_progress", "not_worn", "not_synced"])
    .describe(
      "recorded: has a value, which can be zero. in_progress: today, so any value is a running total. not_worn: the device was off. not_synced: the device has not uploaded this day. Days that are not_worn or not_synced are unknown, not inactive.",
    ),
};
const minutes = {
  light: z.number(),
  moderate: z.number(),
  vigorous: z.number(),
};
const recordedDays = z
  .number()
  .describe("How many recorded days the average uses.");

const outputSchema = z.object({
  from: z.string(),
  to: z.string(),
  as_of: z.string().describe("UTC. When the data was fetched from Google."),
  stale: z
    .boolean()
    .describe("True if Google could not be reached to refresh the data."),
  steps: z.object({
    recorded_days: recordedDays,
    average: z.number().nullable().describe("Steps per recorded day."),
    days: z.array(z.object({ ...dayFields, steps: z.number().optional() })),
  }),
  active_minutes: z.object({
    recorded_days: recordedDays,
    average: z
      .object(minutes)
      .nullable()
      .describe("Minutes per recorded day, by intensity."),
    days: z.array(
      z.object({ ...dayFields, ...z.object(minutes).partial().shape }),
    ),
  }),
  limitations: z.string(),
});

type Output = z.infer<typeof outputSchema>;

export function registerActivitySummary(
  server: McpServer,
  deps: ServerDeps,
): void {
  server.registerTool(
    "get_activity_summary",
    {
      title: "Activity summary",
      description:
        "Returns the user's daily steps and active minutes from their wearable, with averages. The range ends today. Averages use only recorded days: say how many days were used, and never describe a not_worn or not_synced day as inactive.",
      inputSchema: z.object({
        days: z
          .number()
          .int()
          .min(1)
          .max(90)
          .default(30)
          .describe("Number of days, including today."),
      }),
      outputSchema,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ days }) =>
      runPersonalDataTool("get_activity_summary", deps, async () => {
        const range = lastDays(days, deps.now());
        const [steps, activeMinutes] = await Promise.all([
          deps.connector.getDailySteps(range),
          deps.connector.getDailyActiveMinutes(range),
        ]);
        if (!steps.ok) return { ok: false, error: healthFailure(steps.error) };
        if (!activeMinutes.ok) {
          return { ok: false, error: healthFailure(activeMinutes.error) };
        }
        const older =
          steps.value.asOf < activeMinutes.value.asOf ? steps : activeMinutes;
        const value: Output = {
          ...range,
          as_of: older.value.asOf,
          stale: steps.value.stale || activeMinutes.value.stale,
          steps: summarizeSteps(steps.value.days),
          active_minutes: summarizeMinutes(activeMinutes.value.days),
          limitations: LIMITATIONS,
        };
        return { ok: true, value, text: describe(value) };
      }),
  );
}

function summarizeSteps(days: DailySteps[]): Output["steps"] {
  const recorded = days.filter((day) => day.status === "recorded");
  return {
    recorded_days: recorded.length,
    average: recorded.length ? average(recorded.map((d) => d.steps)) : null,
    days,
  };
}

function summarizeMinutes(
  days: DailyActiveMinutes[],
): Output["active_minutes"] {
  const recorded = days.filter((day) => day.status === "recorded");
  return {
    recorded_days: recorded.length,
    average: recorded.length
      ? {
          light: average(recorded.map((d) => d.light)),
          moderate: average(recorded.map((d) => d.moderate)),
          vigorous: average(recorded.map((d) => d.vigorous)),
        }
      : null,
    days,
  };
}

const average = (values: number[]) =>
  Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);

function describe({ steps, active_minutes, ...value }: Output): string {
  const count = (status: string) =>
    steps.days.filter((day) => day.status === status).length;
  const minutes = active_minutes.average;
  return [
    `${value.from} to ${value.to}, fetched ${value.as_of}.`,
    ...(value.stale
      ? ["The data could not be refreshed, so it may be out of date."]
      : []),
    steps.average === null
      ? "No full days of steps are recorded."
      : `Average ${steps.average} steps a day, from ${steps.recorded_days} of ${steps.days.length} days.`,
    ...(minutes
      ? [
          `Average active minutes a day: ${minutes.light} light, ${minutes.moderate} moderate, ${minutes.vigorous} vigorous, from ${active_minutes.recorded_days} days.`,
        ]
      : []),
    `Unknown, not inactive: ${count("not_worn")} days not worn, ${count("not_synced")} not synced.`,
    value.limitations,
  ].join("\n");
}
