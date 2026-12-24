import {
  type DailyActiveMinutes,
  type DailySeries,
  type DailySleep,
  type DailySteps,
  explainHealthError,
  type HealthConnector,
  type HealthError,
  sleepMinutes,
} from "../health-connector/index.js";
import type { Result } from "../shared/result.js";
import type { CliIo } from "./io.js";

export type SyncDeps = Pick<HealthConnector, "sync">;

const DEFAULT_DAYS = 30;
const MAX_DAYS = 90;

export async function runSync(
  args: readonly string[],
  io: CliIo,
  connector: SyncDeps,
): Promise<number> {
  const days = parseDays(args);
  if (days === null) {
    io.err(`Usage: npm run cli -- sync [--days 1-${MAX_DAYS}]`);
    return 1;
  }
  const { steps, activeMinutes, sleep } = await connector.sync(days);
  const printedSteps = print(io, "Steps", steps, describeSteps);
  io.out("");
  const printedMinutes = print(
    io,
    "Active minutes",
    activeMinutes,
    describeActiveMinutes,
  );
  io.out("");
  const printedSleep = print(io, "Sleep", sleep, describeSleep);
  return printedSteps && printedMinutes && printedSleep ? 0 : 1;
}

function print<Day extends DailySteps | DailyActiveMinutes | DailySleep>(
  io: CliIo,
  title: string,
  result: Result<DailySeries<Day>, HealthError>,
  describeValue: (day: Day) => string | null,
): boolean {
  if (!result.ok) {
    const { message, nextStep } = explainHealthError(result.error);
    io.err(`${title}: ${message}\n${nextStep}`);
    return false;
  }
  io.out(title);
  for (const day of result.value.days) {
    io.out(`${day.date}  ${describeDay(day.status, describeValue(day))}`);
  }
  return true;
}

function parseDays(args: readonly string[]): number | null {
  if (args.length === 0) return DEFAULT_DAYS;
  const [flag, value, ...rest] = args;
  if (flag !== "--days" || rest.length > 0) return null;
  const days = Number(value);
  return Number.isInteger(days) && days >= 1 && days <= MAX_DAYS ? days : null;
}

const describeSteps = (day: DailySteps) =>
  "steps" in day ? `${day.steps} steps` : null;

const describeActiveMinutes = (day: DailyActiveMinutes) =>
  "light" in day
    ? `${day.light} light, ${day.moderate} moderate, ${day.vigorous} vigorous`
    : null;

function describeSleep(day: DailySleep): string | null {
  if (day.status !== "recorded") return null;
  const { night, naps } = sleepMinutes(day.sessions);
  const nightText = night === null ? "no night sleep" : hours(night);
  return naps ? `${nightText}, naps ${hours(naps)}` : nightText;
}

const hours = (minutes: number) =>
  `${Math.floor(minutes / 60)} h ${minutes % 60} min`;

function describeDay(
  status: (DailySteps | DailySleep)["status"],
  value: string | null,
) {
  switch (status) {
    case "recorded":
      return value;
    case "in_progress":
      return value === null ? "no data yet today" : `${value} (so far)`;
    case "not_worn":
      return "not worn";
    case "not_synced":
      return "not synced";
    case "no_record":
      return "no record";
  }
}
