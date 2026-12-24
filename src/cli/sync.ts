import {
  type DailySteps,
  explainHealthError,
  type HealthConnector,
} from "../health-connector/index.js";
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
  const { steps } = await connector.sync(days);
  if (!steps.ok) {
    const { message, nextStep } = explainHealthError(steps.error);
    io.err(`Steps: ${message}\n${nextStep}`);
    return 1;
  }
  for (const day of steps.value.days) io.out(`${day.date}  ${describe(day)}`);
  return 0;
}

function parseDays(args: readonly string[]): number | null {
  if (args.length === 0) return DEFAULT_DAYS;
  const [flag, value, ...rest] = args;
  if (flag !== "--days" || rest.length > 0) return null;
  const days = Number(value);
  return Number.isInteger(days) && days >= 1 && days <= MAX_DAYS ? days : null;
}

function describe(day: DailySteps): string {
  switch (day.status) {
    case "recorded":
      return `${day.steps} steps`;
    case "in_progress":
      return day.steps === undefined
        ? "no data yet today"
        : `${day.steps} steps (so far)`;
    case "not_worn":
      return "not worn";
    case "not_synced":
      return "not synced";
  }
}
