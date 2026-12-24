import {
  explainHealthError,
  type HealthConnector,
} from "../health-connector/index.js";
import type { CliIo } from "./io.js";

export type DevicesDeps = Pick<HealthConnector, "getDeviceStatus">;

export async function runDevices(
  args: readonly string[],
  io: CliIo,
  connector: DevicesDeps,
): Promise<number> {
  if (args.length > 0) {
    io.err("Usage: npm run cli -- devices");
    return 1;
  }
  const devices = await connector.getDeviceStatus();
  if (!devices.ok) {
    const { message, nextStep } = explainHealthError(devices.error);
    io.err(`${message}\n${nextStep}`);
    return 1;
  }
  if (devices.value.length === 0) {
    io.out("No paired devices. Pair one in the Google Health app.");
  }
  for (const { name, type, lastSyncTime } of devices.value) {
    const sync = lastSyncTime
      ? `last synced ${new Date(lastSyncTime).toLocaleString()}`
      : "not synced yet";
    io.out(`${name} (${type.toLowerCase()}): ${sync}`);
  }
  return 0;
}
