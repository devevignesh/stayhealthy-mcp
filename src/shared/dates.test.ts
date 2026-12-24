import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addDays,
  datesIn,
  endOfLocalDay,
  lastDays,
  localDate,
  splitRange,
} from "./dates.js";

const originalZone = process.env.TZ;
beforeEach(() => {
  process.env.TZ = "America/New_York";
});
afterEach(() => {
  if (originalZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalZone;
});

describe("local dates", () => {
  it("changes at local midnight, not UTC midnight", () => {
    expect(localDate(new Date("2026-12-24T04:59:59Z"))).toBe("2026-12-23");
    expect(localDate(new Date("2026-12-24T05:00:00Z"))).toBe("2026-12-24");
  });

  it("ends 23-hour and 25-hour days at local midnight", () => {
    expect(endOfLocalDay("2026-03-08").toISOString()).toBe(
      "2026-03-09T04:00:00.000Z",
    );
    expect(endOfLocalDay("2026-11-01").toISOString()).toBe(
      "2026-11-02T05:00:00.000Z",
    );
  });

  it("counts days across daylight-saving, month and year changes", () => {
    expect(addDays("2026-03-07", 2)).toBe("2026-03-09");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
    expect(lastDays(3, new Date("2026-11-02T04:30:00Z"))).toEqual({
      from: "2026-10-30",
      to: "2026-11-01",
    });
  });
});

describe("splitRange", () => {
  it("leaves no gaps or overlaps", () => {
    const range = { from: "2026-11-25", to: "2026-12-24" };
    const parts = splitRange(range, 14);
    expect(parts.map((part) => datesIn(part).length)).toEqual([14, 14, 2]);
    expect(parts.flatMap(datesIn)).toEqual(datesIn(range));
  });
});
