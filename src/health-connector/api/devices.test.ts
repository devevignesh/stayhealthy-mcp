import { describe, expect, it } from "vitest";
import { ok } from "../../shared/result.js";
import type { HealthClient } from "./client.js";
import { fetchDevices } from "./devices.js";

function clientWith(pages: unknown[]) {
  const queries: unknown[] = [];
  const client: HealthClient = {
    async request({ query, schema }) {
      queries.push(query);
      return ok(schema.parse(pages.shift()));
    },
  };
  return { client, queries };
}

describe("fetchDevices", () => {
  it("follows every page and keeps only what users need", async () => {
    const { client, queries } = clientWith([
      {
        pairedDevices: [
          {
            name: "users/123/pairedDevices/456",
            deviceType: "TRACKER",
            batteryStatus: "High",
            batteryLevel: 90,
            lastSyncTime: "2026-12-24T09:30:00.123456789Z",
            deviceVersion: "Fitbit Air",
            macAddress: "AA:BB:CC:DD:EE:FF",
            features: ["STEPS"],
          },
        ],
        nextPageToken: "page-2",
      },
      { pairedDevices: [{ deviceType: "SCALE", deviceVersion: "Aria" }] },
    ]);

    expect(await fetchDevices(client)).toEqual(
      ok([
        {
          name: "Fitbit Air",
          type: "TRACKER",
          lastSyncTime: "2026-12-24T09:30:00.123Z",
        },
        { name: "Aria", type: "SCALE", lastSyncTime: null },
      ]),
    );
    expect(queries).toEqual([
      { pageSize: "100" },
      { pageSize: "100", pageToken: "page-2" },
    ]);
  });

  it("returns an empty list when nothing is paired", async () => {
    expect(await fetchDevices(clientWith([{}]).client)).toEqual(ok([]));
  });

  it("stops if Google repeats a page token", async () => {
    const page = { nextPageToken: "same" };
    expect(await fetchDevices(clientWith([page, page]).client)).toEqual({
      ok: false,
      error: "invalid_response",
    });
  });
});
