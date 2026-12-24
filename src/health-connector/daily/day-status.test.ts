import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { activityStatus, lastWearableSync } from "./day-status.js";

const originalZone = process.env.TZ;
beforeEach(() => {
  process.env.TZ = "America/New_York";
});
afterEach(() => {
  if (originalZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalZone;
});

const status = (
  date: string,
  lastSync: string | null,
  hasValue = false,
  today = "2026-12-24",
) => activityStatus({ date, today, lastSync, hasValue });

describe("activityStatus", () => {
  it("treats a day without a value as not worn only if it ended before the last sync", () => {
    // Local midnight at the end of December 22 is 05:00 UTC.
    expect(status("2026-12-22", "2026-12-23T05:00:00.000Z")).toBe("not_worn");
    expect(status("2026-12-22", "2026-12-23T04:59:59.000Z")).toBe("not_synced");
  });

  it("uses the real end of a daylight-saving day", () => {
    const today = "2026-11-05";
    expect(status("2026-11-01", "2026-11-02T04:30:00.000Z", false, today)).toBe(
      "not_synced",
    );
    expect(status("2026-11-01", "2026-11-02T05:00:00.000Z", false, today)).toBe(
      "not_worn",
    );
  });

  it("does not claim a day was unworn when the sync time is unknown", () => {
    expect(status("2026-12-20", null)).toBe("not_synced");
  });

  it("keeps recorded days, and today as in progress", () => {
    expect(status("2026-12-20", null, true)).toBe("recorded");
    expect(status("2026-12-24", "2026-12-24T12:00:00.000Z", true)).toBe(
      "in_progress",
    );
    expect(status("2026-12-24", null)).toBe("in_progress");
  });
});

describe("lastWearableSync", () => {
  const device = (name: string, type: string, lastSyncTime: string | null) => ({
    name,
    type,
    lastSyncTime,
  });

  it("uses the latest wearable and ignores the phone and scales", () => {
    expect(
      lastWearableSync([
        device("Fitbit Air", "TRACKER", "2026-12-22T10:00:00.000Z"),
        device("Charge 6", "TRACKER", "2026-12-23T10:00:00.000Z"),
        device("Sense", "TRACKER", null),
        device("MobileTrack", "TRACKER", "2026-12-24T10:00:00.000Z"),
        device("Aria", "SCALE", "2026-12-24T11:00:00.000Z"),
      ]),
    ).toBe("2026-12-23T10:00:00.000Z");
  });

  it("is unknown when no wearable has synced", () => {
    expect(
      lastWearableSync([
        device("MobileTrack", "TRACKER", "2026-12-24T10:00:00.000Z"),
      ]),
    ).toBeNull();
  });
});
