import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AppDatabase, openDatabase } from "../db/connection.js";
import { addDays, dateParts, formatDate, lastDays } from "../shared/dates.js";
import { err, ok } from "../shared/result.js";
import type { HealthClient, HealthError } from "./api/client.js";
import { GOOGLE_SCOPES } from "./auth/oauth.js";
import { createHealthConnector } from "./connector.js";

const NOW = new Date(2026, 11, 24, 12);

let directory: string;
let db: AppDatabase;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "stayhealthy-connector-"));
  db = openDatabase(directory);
});
afterEach(() => {
  db.$client.close();
  rmSync(directory, { recursive: true });
});

function connectorWith(options: {
  scopes?: string[];
  get?: HealthClient["request"];
}) {
  const { scopes } = options;
  return createHealthConnector({
    store: {
      load: async () =>
        scopes
          ? {
              client: { clientId: "id", clientSecret: "secret" },
              grant: {
                refreshToken: "refresh",
                scopes,
                obtainedAt: "2026-12-24T06:00:00.000Z",
              },
            }
          : null,
    },
    consent: { hasAiConsent: () => false },
    client: { request: options.get ?? (async () => err("not_connected")) },
    db,
    now: () => NOW,
  });
}

describe("health connector", () => {
  it("reports no connection", async () => {
    expect(await connectorWith({}).getConnectionStatus()).toEqual({
      googleConnected: false,
      missingFeatures: [],
      aiConsent: false,
    });
  });

  it("names the features whose permission was declined", async () => {
    const connector = connectorWith({ scopes: [GOOGLE_SCOPES[0]] });
    expect(await connector.getConnectionStatus()).toMatchObject({
      googleConnected: true,
      missingFeatures: ["sleep", "devices"],
    });
  });

  it("returns device status or the reason it is missing", async () => {
    const connector = connectorWith({
      get: async ({ schema }) =>
        ok(schema.parse({ pairedDevices: [{ deviceVersion: "Fitbit Air" }] })),
    });
    expect(await connector.getDeviceStatus()).toMatchObject({
      value: [{ name: "Fitbit Air", lastSyncTime: null }],
    });
    expect(await connectorWith({}).getDeviceStatus()).toEqual(
      err("not_connected"),
    );
  });

  it("splits 30 days of active minutes with no gap or overlap", async () => {
    const google = fakeGoogle();
    const connector = connectorWith({ get: google.request });
    const result = await connector.getDailyActiveMinutes(lastDays(30, NOW));

    expect(google.ranges["active-minutes"]).toEqual([
      { from: "2026-11-25", until: "2026-12-09" },
      { from: "2026-12-09", until: "2026-12-23" },
      { from: "2026-12-23", until: "2026-12-25" },
    ]);
    const days = result.ok ? result.value.days : [];
    expect(days).toHaveLength(30);
    expect(days[0]).toEqual({
      date: "2026-11-25",
      status: "recorded",
      light: 60,
      moderate: 0,
      vigorous: 0,
    });
  });

  it.each([
    ["steps", "activeMinutes", "active-minutes"],
    ["activeMinutes", "steps", "steps"],
  ] as const)(
    "keeps %s when %s cannot be synced",
    async (kept, lost, fails) => {
      const google = fakeGoogle(fails);
      const result = await connectorWith({ get: google.request }).sync(3);

      expect(result[lost]).toEqual(err("unavailable"));
      expect(result[kept]).toMatchObject({
        ok: true,
        value: { days: [{ status: "recorded" }, {}, {}] },
      });
    },
  );
});

describe("getSleep", () => {
  const sleeping = (points: unknown[]): HealthClient["request"] => {
    return async ({ path, schema }) =>
      ok(schema.parse(path === "pairedDevices" ? {} : { dataPoints: points }));
  };
  const endingToday = {
    sleep: {
      interval: {
        startTime: "2026-12-24T00:00:00Z",
        endTime: "2026-12-24T07:00:00Z",
        endUtcOffset: "0s",
      },
      summary: { minutesAsleep: "400" },
    },
  };

  it("counts last night as recorded and other dates as no record", async () => {
    const connector = connectorWith({ get: sleeping([endingToday]) });
    expect(await connector.getSleep(lastDays(2, NOW))).toMatchObject({
      ok: true,
      value: {
        days: [
          { date: "2026-12-23", status: "no_record" },
          {
            date: "2026-12-24",
            status: "recorded",
            sessions: [{ minutesAsleep: 400, nap: false }],
          },
        ],
      },
    });
  });

  it("keeps activity when the sleep permission was declined", async () => {
    const google = fakeGoogle("sleep", "scope_missing");
    const result = await connectorWith({ get: google.request }).sync(3);
    expect(result.sleep).toEqual(err("scope_missing"));
    expect(result.steps.ok && result.activeMinutes.ok).toBe(true);
  });
});

/** Answers with the same values for every day. */
function fakeGoogle(fails?: string, error: HealthError = "unavailable") {
  const ranges: Record<string, { from: string; until: string }[]> = {};
  const request: HealthClient["request"] = async ({ path, body, schema }) => {
    const type = path.split("/")[1];
    if (!type) return ok(schema.parse({ pairedDevices: [] }));
    if (type === fails) return err(error);
    if (type === "sleep") return ok(schema.parse({}));

    const { start, end } = (
      body as { range: Record<"start" | "end", { date: DateParts }> }
    ).range;
    const toText = ({ year, month, day }: DateParts) =>
      formatDate(year, month, day);
    const from = toText(start.date);
    const until = toText(end.date);
    ranges[type] = [...(ranges[type] ?? []), { from, until }];

    const rollupDataPoints = [];
    for (let date = from; date < until; date = addDays(date, 1)) {
      rollupDataPoints.push({
        civilStartTime: { date: dateParts(date) },
        steps: { countSum: "5000" },
        activeMinutes: {
          activeMinutesRollupByActivityLevel: [
            { activityLevel: "LIGHT", activeMinutesSum: "60" },
          ],
        },
      });
    }
    return ok(schema.parse({ rollupDataPoints }));
  };
  return { ranges, request };
}

type DateParts = ReturnType<typeof dateParts>;
