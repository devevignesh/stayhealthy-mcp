import { z } from "zod";
import { err, ok, type Result } from "../../shared/result.js";
import { GOOGLE_SCOPES } from "../auth/oauth.js";
import type { HealthClient, HealthError } from "./client.js";

export interface DeviceStatus {
  name: string;
  type: string;
  /** Null when Google reports no sync yet. */
  lastSyncTime: string | null;
}

const pageSchema = z.object({
  pairedDevices: z
    .array(
      z.object({
        deviceType: z.string().default("UNKNOWN"),
        deviceVersion: z.string().default("Unknown device"),
        lastSyncTime: z.iso.datetime({ offset: true }).optional(),
      }),
    )
    .default([]),
  nextPageToken: z.string().optional(),
});

/** Lists paired devices. Hardware addresses and Google IDs are dropped. */
export async function fetchDevices(
  client: HealthClient,
): Promise<Result<DeviceStatus[], HealthError>> {
  const devices: DeviceStatus[] = [];
  const seen = new Set<string>();
  let pageToken: string | undefined;
  do {
    const page = await client.request({
      path: "pairedDevices",
      query: { pageSize: "100", ...(pageToken ? { pageToken } : {}) },
      scope: GOOGLE_SCOPES[2],
      schema: pageSchema,
    });
    if (!page.ok) return page;
    for (const device of page.value.pairedDevices) {
      devices.push({
        name: device.deviceVersion,
        type: device.deviceType,
        lastSyncTime: device.lastSyncTime
          ? new Date(device.lastSyncTime).toISOString()
          : null,
      });
    }
    pageToken = page.value.nextPageToken;
    if (pageToken) {
      if (seen.has(pageToken)) return err("invalid_response");
      seen.add(pageToken);
    }
  } while (pageToken);
  return ok(devices);
}
