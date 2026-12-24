import { describe, expect, it } from "vitest";
import { err, ok } from "../../shared/result.js";
import type { HealthClient } from "./client.js";
import { fetchDailySteps } from "./steps.js";

const RANGE = { from: "2026-12-30", to: "2027-01-01" };
const point = (year: number, month: number, day: number, steps?: object) => ({
  civilStartTime: { date: { year, month, day }, time: {} },
  civilEndTime: { date: { year, month, day: day + 1 }, time: {} },
  ...(steps ? { steps } : {}),
});

function clientWith(pages: unknown[]) {
  const requests: { path: string; body: unknown }[] = [];
  const client: HealthClient = {
    async request({ path, body, schema }) {
      requests.push({ path, body });
      const parsed = schema.safeParse(pages.shift());
      return parsed.success ? ok(parsed.data) : err("invalid_response");
    },
  };
  return { client, requests };
}

describe("fetchDailySteps", () => {
  it("asks for wearable data with an exclusive end and follows pages", async () => {
    const { client, requests } = clientWith([
      {
        rollupDataPoints: [point(2026, 12, 30, { countSum: "8123" })],
        nextPageToken: "p2",
      },
      { rollupDataPoints: [point(2027, 1, 1, { countSum: "12" })] },
    ]);

    expect(await fetchDailySteps(client, RANGE)).toEqual(
      ok(
        new Map([
          ["2026-12-30", { steps: 8123 }],
          ["2027-01-01", { steps: 12 }],
        ]),
      ),
    );
    const body = {
      range: {
        start: { date: { year: 2026, month: 12, day: 30 } },
        end: { date: { year: 2027, month: 1, day: 2 } },
      },
      windowSizeDays: 1,
      dataSourceFamily: "users/me/dataSourceFamilies/google-wearables",
    };
    expect(requests).toEqual([
      { path: "dataTypes/steps/dataPoints:dailyRollUp", body },
      {
        path: "dataTypes/steps/dataPoints:dailyRollUp",
        body: { ...body, pageToken: "p2" },
      },
    ]);
  });

  it("keeps a zero and leaves out an unset day", async () => {
    const { client } = clientWith([
      {
        rollupDataPoints: [
          point(2026, 12, 30, { countSum: "0" }),
          point(2026, 12, 31),
        ],
      },
    ]);
    expect(await fetchDailySteps(client, RANGE)).toEqual(
      ok(new Map([["2026-12-30", { steps: 0 }]])),
    );
  });

  it.each([
    ["a negative count", [point(2026, 12, 30, { countSum: "-5" })]],
    ["text", [point(2026, 12, 30, { countSum: "many" })]],
    ["a missing count", [point(2026, 12, 30, {})]],
  ])("rejects %s", async (_, rollupDataPoints) => {
    const { client } = clientWith([{ rollupDataPoints }]);
    expect(await fetchDailySteps(client, RANGE)).toEqual(
      err("invalid_response"),
    );
  });
});
