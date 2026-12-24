import { describe, expect, it } from "vitest";
import { err, ok } from "../../shared/result.js";
import type { HealthClient } from "./client.js";
import { fetchDailySleep, sleepMinutes } from "./sleep.js";

const RANGE = { from: "2026-10-31", to: "2026-11-02" };

const session = (
  startTime: string,
  endTime: string,
  options: { offset?: string; asleep?: string | null; nap?: boolean } = {},
) => ({
  dataPointName: "users/1/dataTypes/sleep/dataPoints/2",
  sleep: {
    interval: {
      startTime,
      startUtcOffset: "-14400s",
      endTime,
      endUtcOffset: options.offset ?? "-18000s",
    },
    metadata: { processed: true, ...(options.nap ? { nap: true } : {}) },
    ...(options.asleep === null
      ? {}
      : { summary: { minutesAsleep: options.asleep ?? "420" } }),
  },
});

function clientWith(...pages: unknown[]) {
  const requests: { path: string; query?: Record<string, string> }[] = [];
  const client: HealthClient = {
    async request({ path, query, schema }) {
      requests.push({ path, ...(query ? { query } : {}) });
      const parsed = schema.safeParse(pages.shift());
      return parsed.success ? ok(parsed.data) : err("invalid_response");
    },
  };
  return { client, requests };
}

const datesOf = async (...dataPoints: unknown[]) => {
  const result = await fetchDailySleep(
    clientWith({ dataPoints }).client,
    RANGE,
  );
  return result.ok ? [...result.value.keys()] : result.error;
};

describe("fetchDailySleep", () => {
  it("filters on the end time and follows pages of 25", async () => {
    const { client, requests } = clientWith(
      {
        dataPoints: [session("2026-10-31T03:00:00Z", "2026-10-31T11:00:00Z")],
        nextPageToken: "p2",
      },
      { dataPoints: [session("2026-11-02T04:00:00Z", "2026-11-02T12:00:00Z")] },
    );
    const result = await fetchDailySleep(client, RANGE);

    expect(result.ok && [...result.value.keys()]).toEqual([
      "2026-10-31",
      "2026-11-02",
    ]);
    const query = {
      filter:
        'sleep.interval.civil_end_time >= "2026-10-31" AND sleep.interval.civil_end_time < "2026-11-03"',
      pageSize: "25",
      dataSourceFamily: "users/me/dataSourceFamilies/google-wearables",
    };
    expect(requests).toEqual([
      { path: "dataTypes/sleep/dataPoints:reconcile", query },
      {
        path: "dataTypes/sleep/dataPoints:reconcile",
        query: { ...query, pageToken: "p2" },
      },
    ]);
  });

  it("uses the local date on which the sleep ended", async () => {
    // Across midnight: 23:00 on October 31 to 07:00 on November 1.
    expect(
      await datesOf(session("2026-11-01T03:00:00Z", "2026-11-01T12:00:00Z")),
    ).toEqual(["2026-11-01"]);
    // 23:30 local, although it is already the next day in UTC.
    expect(
      await datesOf(session("2026-11-02T01:00:00Z", "2026-11-02T04:30:00Z")),
    ).toEqual(["2026-11-01"]);
  });

  it("uses the offset after the clocks change", async () => {
    // 00:30 with the new offset would be 01:30 with the old one, and
    // 23:30 the day before with the new one is 00:30 with the old one.
    const end = "2026-11-02T04:30:00Z";
    expect(await datesOf(session("2026-11-02T01:00:00Z", end))).toEqual([
      "2026-11-01",
    ]);
    expect(
      await datesOf(
        session("2026-11-02T01:00:00Z", end, { offset: "-14400s" }),
      ),
    ).toEqual(["2026-11-02"]);
  });

  it("keeps several sessions on one date, and marks naps", async () => {
    const { client } = clientWith({
      dataPoints: [
        session("2026-11-01T19:00:00Z", "2026-11-01T19:40:00Z", {
          asleep: "35",
          nap: true,
        }),
        session("2026-11-01T03:00:00Z", "2026-11-01T11:00:00Z"),
      ],
    });
    expect(await fetchDailySleep(client, RANGE)).toEqual(
      ok(
        new Map([
          [
            "2026-11-01",
            {
              sessions: [
                {
                  start: "2026-11-01T03:00:00.000Z",
                  end: "2026-11-01T11:00:00.000Z",
                  minutesAsleep: 420,
                  nap: false,
                },
                {
                  start: "2026-11-01T19:00:00.000Z",
                  end: "2026-11-01T19:40:00.000Z",
                  minutesAsleep: 35,
                  nap: true,
                },
              ],
            },
          ],
        ]),
      ),
    );
  });

  it("leaves out a session Google has not finished processing", async () => {
    expect(
      await datesOf(
        session("2026-11-01T03:00:00Z", "2026-11-01T11:00:00Z", {
          asleep: null,
        }),
      ),
    ).toEqual([]);
  });

  it("rejects a malformed session", async () => {
    expect(await datesOf({ sleep: {} })).toBe("invalid_response");
    expect(
      await datesOf(
        session("2026-11-01T03:00:00Z", "2026-11-01T11:00:00Z", {
          asleep: "-5",
        }),
      ),
    ).toBe("invalid_response");
  });
});

describe("sleepMinutes", () => {
  const part = (minutesAsleep: number, nap = false) => ({
    start: "",
    end: "",
    minutesAsleep,
    nap,
  });

  it("totals night sleep and naps separately", () => {
    expect(sleepMinutes([part(200), part(150), part(30, true)])).toEqual({
      night: 350,
      naps: 30,
    });
  });

  it("has no night value when only a nap was recorded", () => {
    expect(sleepMinutes([part(30, true)])).toEqual({ night: null, naps: 30 });
  });
});
