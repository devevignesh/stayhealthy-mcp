import type { Result } from "../shared/result.js";
import type { HealthClient, HealthError } from "./api/client.js";
import { type DeviceStatus, fetchDevices } from "./api/devices.js";
import { GOOGLE_SCOPES } from "./auth/oauth.js";
import type { TokenStore } from "./auth/token-store.js";
import type { ConsentLog } from "./consent.js";

export type HealthFeature = "activity" | "sleep" | "devices";

export interface ConnectionStatus {
  /** A sign-in is saved. Google may still have expired it. */
  googleConnected: boolean;
  /** Features whose Google permission was declined. */
  missingFeatures: HealthFeature[];
  aiConsent: boolean;
}

export interface HealthConnector {
  hasAiConsent(): boolean;
  getConnectionStatus(): Promise<ConnectionStatus>;
  getDeviceStatus(): Promise<Result<DeviceStatus[], HealthError>>;
}

const SCOPE_FEATURES: [(typeof GOOGLE_SCOPES)[number], HealthFeature][] = [
  [GOOGLE_SCOPES[0], "activity"],
  [GOOGLE_SCOPES[1], "sleep"],
  [GOOGLE_SCOPES[2], "devices"],
];

export function createHealthConnector(deps: {
  store: Pick<TokenStore, "load">;
  consent: Pick<ConsentLog, "hasAiConsent">;
  client: HealthClient;
}): HealthConnector {
  return {
    hasAiConsent: () => deps.consent.hasAiConsent(),
    async getConnectionStatus() {
      const connection = await deps.store.load();
      const scopes = connection?.grant.scopes;
      return {
        googleConnected: connection !== null,
        missingFeatures: scopes
          ? SCOPE_FEATURES.filter(([scope]) => !scopes.includes(scope)).map(
              ([, feature]) => feature,
            )
          : [],
        aiConsent: deps.consent.hasAiConsent(),
      };
    },
    getDeviceStatus: () => fetchDevices(deps.client),
  };
}
