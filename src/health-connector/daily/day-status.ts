import { endOfLocalDay } from "../../shared/dates.js";
import type { DeviceStatus } from "../api/devices.js";

export type DayStatus =
  "recorded" | "in_progress" | "not_worn" | "not_synced" | "no_record";

export interface DayFacts {
  date: string;
  today: string;
  /** Null when unknown. */
  lastSync: string | null;
  hasValue: boolean;
}

export function activityStatus(day: DayFacts): DayStatus {
  if (day.date === day.today) return "in_progress";
  if (day.hasValue) return "recorded";
  return endedBeforeSync(day.date, day.lastSync) ? "not_worn" : "not_synced";
}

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
