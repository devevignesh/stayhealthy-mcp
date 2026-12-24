import { describe, expect, it } from "vitest";
import type { AppDatabase } from "../db/connection.js";
import { err, ok } from "../shared/result.js";
import type { HealthClient } from "./api/client.js";
import { GOOGLE_SCOPES } from "./auth/oauth.js";
import { createHealthConnector } from "./connector.js";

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
    // These tests read no daily data.
    db: undefined as unknown as AppDatabase,
    now: () => new Date(),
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
});
