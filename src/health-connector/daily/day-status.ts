import { endOfLocalDay } from "../../shared/dates.js";
import type { DeviceStatus } from "../api/devices.js";

export type ActivityStatus =
  "recorded" | "in_progress" | "not_worn" | "not_synced";
export type SleepStatus = "recorded" | "no_record";
export type DayStatus = ActivityStatus | SleepStatus;

export interface DayFacts {
  date: string;
  today: string;
  /** Null when unknown. */
  lastSync: string | null;
  hasValue: boolean;
}

export function activityStatus(day: DayFacts): ActivityStatus {
  if (day.date === day.today) return "in_progress";
  if (day.hasValue) return "recorded";
  return endedBeforeSync(day.date, day.lastSync) ? "not_worn" : "not_synced";
}

/** Sleep that ended today is already complete, so today needs no own status. */
export const sleepStatus = ({ hasValue }: DayFacts): SleepStatus =>
  hasValue ? "recorded" : "no_record";

/** Whether the device has uploaded the whole day. */
export function endedBeforeSync(date: string, lastSync: string | null) {
  return lastSync !== null && endOfLocalDay(date) <= new Date(lastSync);
}

/** The Google Health app's own phone entry. It also has the type TRACKER. */
const PHONE = "MobileTrack";

export function lastWearableSync(
  devices: readonly DeviceStatus[],
): string | null {
  const times = devices.flatMap(({ name, type, lastSyncTime }) =>
    type === "TRACKER" && name !== PHONE && lastSyncTime ? [lastSyncTime] : [],
  );
  return times.sort().at(-1) ?? null;
}
