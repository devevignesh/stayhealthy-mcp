import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { type DailySleep, sleepMinutes } from "../../health-connector/index.js";
import { lastDays } from "../../shared/dates.js";
import { healthFailure } from "../errors.js";
import { runPersonalDataTool } from "../personal-data-tool.js";
import type { ServerDeps } from "../server.js";

const LIMITATIONS =
  "A night has no record if the device was not worn, has not synced or, for today, the user has not slept yet. The reason cannot be detected. Sleep times are the device's estimates.";

const nightSchema = z.object({
  date: z
    .string()
    .describe("Local calendar day on which the sleep ended, YYYY-MM-DD."),
  status: z
    .enum(["recorded", "no_record"])
    .describe("no_record: the night is unknown. It is not zero sleep."),
  minutes_asleep: z
    .number()
    .optional()
    .describe("Night sleep, without naps. Present only if recorded."),
  nap_minutes: z
    .number()
    .optional()
    .describe("Naps that ended this day. Not part of any night or average."),
});

const outputSchema = z.object({
  from: z.string(),
  to: z.string(),
  as_of: z.string().describe("UTC. When the data was fetched from Google."),
  stale: z
    .boolean()
    .describe("True if Google could not be reached to refresh the data."),
  recorded_nights: z.number().describe("How many nights the average uses."),
  missing_nights: z.number().describe("Nights with no record."),
  average_minutes_asleep: z
    .number()
    .nullable()
    .describe("Minutes per recorded night."),
  nights: z.array(nightSchema),
  limitations: z.string(),
});

type Night = z.infer<typeof nightSchema>;
type Output = z.infer<typeof outputSchema>;

export function registerSleepSummary(
  server: McpServer,
  deps: ServerDeps,
): void {
  server.registerTool(
    "get_sleep_summary",
    {
      title: "Sleep summary",
      description:
        "Returns how long the user slept each night according to their wearable, with an average. The range ends today. The average uses only recorded nights: say how many nights were used, and never describe a night with no record as a night without sleep.",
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
      runPersonalDataTool("get_sleep_summary", deps, async () => {
        const range = lastDays(days, deps.now());
        const sleep = await deps.connector.getSleep(range);
        if (!sleep.ok) return { ok: false, error: healthFailure(sleep.error) };
        const nights = sleep.value.days.map(toNight);
        const recorded = nights.flatMap((night) => night.minutes_asleep ?? []);
        const value: Output = {
          ...range,
          as_of: sleep.value.asOf,
          stale: sleep.value.stale,
          recorded_nights: recorded.length,
          missing_nights: nights.length - recorded.length,
          average_minutes_asleep: recorded.length
            ? Math.round(
                recorded.reduce((sum, minutes) => sum + minutes, 0) /
                  recorded.length,
              )
            : null,
          nights,
          limitations: LIMITATIONS,
        };
        return { ok: true, value, text: describe(value) };
      }),
  );
}

function toNight(day: DailySleep): Night {
  if (day.status !== "recorded") return { date: day.date, status: "no_record" };
  const { night, naps } = sleepMinutes(day.sessions);
  return night === null
    ? { date: day.date, status: "no_record", nap_minutes: naps }
    : {
        date: day.date,
        status: "recorded",
        minutes_asleep: night,
        nap_minutes: naps,
      };
}

function describe(value: Output): string {
  const average = value.average_minutes_asleep;
  return [
    `${value.from} to ${value.to}, fetched ${value.as_of}.`,
    ...(value.stale
      ? ["The data could not be refreshed, so it may be out of date."]
      : []),
    average === null
      ? "No nights are recorded."
      : `Average ${Math.floor(average / 60)} h ${average % 60} min asleep a night, from ${value.recorded_nights} of ${value.nights.length} nights.`,
    `Unknown, not sleepless: ${value.missing_nights} nights with no record.`,
    value.limitations,
  ].join("\n");
}
