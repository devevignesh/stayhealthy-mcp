import { describe, expect, it } from "vitest";
import { err, ok } from "../../shared/result.js";
import { fetchDailyActiveMinutes } from "./active-minutes.js";
import type { HealthClient } from "./client.js";

const RANGE = { from: "2026-12-22", to: "2026-12-24" };
const point = (day: number, levels?: [string, string][]) => ({
  civilStartTime: { date: { year: 2026, month: 12, day } },
  ...(levels
    ? {
        activeMinutes: {
          activeMinutesRollupByActivityLevel: levels.map(
            ([activityLevel, activeMinutesSum]) => ({
              activityLevel,
              activeMinutesSum,
            }),
          ),
        },
      }
    : {}),
});

function fetchWith(...rollupDataPoints: unknown[]) {
  const paths: string[] = [];
  const client: HealthClient = {
    async request({ path, schema }) {
      paths.push(path);
      const parsed = schema.safeParse({ rollupDataPoints });
      return parsed.success ? ok(parsed.data) : err("invalid_response");
    },
  };
  return { result: fetchDailyActiveMinutes(client, RANGE), paths };
}

describe("fetchDailyActiveMinutes", () => {
  it("reads minutes for each level and leaves out an unset day", async () => {
    const { result, paths } = fetchWith(
      point(22, [
        ["LIGHT", "120"],
        ["MODERATE", "20"],
        ["VIGOROUS", "5"],
      ]),
      point(23),
    );
    expect(await result).toEqual(
      ok(new Map([["2026-12-22", { light: 120, moderate: 20, vigorous: 5 }]])),
    );
    expect(paths).toEqual(["dataTypes/active-minutes/dataPoints:dailyRollUp"]);
  });

  it("counts a level Google leaves out as zero", async () => {
    const { result } = fetchWith(point(22, [["LIGHT", "90"]]), point(23, []));
    expect(await result).toEqual(
      ok(
        new Map([
          ["2026-12-22", { light: 90, moderate: 0, vigorous: 0 }],
          ["2026-12-23", { light: 0, moderate: 0, vigorous: 0 }],
        ]),
      ),
    );
  });

  it("rejects minutes that are not a count", async () => {
    const { result } = fetchWith(point(22, [["LIGHT", "-1"]]));
    expect(await result).toEqual(err("invalid_response"));
  });
});
