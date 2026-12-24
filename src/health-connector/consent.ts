import { desc, eq } from "drizzle-orm";
import type { AppDatabase } from "../db/connection.js";
import { consentEvents } from "../db/schema.js";

/** Change the version whenever the text changes. */
export const GOOGLE_DISCLOSURE = {
  version: "2026-12-24",
  text: `StayHealthy will ask Google for read-only access to your:
  - steps, active minutes, sleep
  - paired devices and their last sync time

Why: to report your activity and to propose and track walking goals.
Where: health data is stored on this Mac in ~/.stayhealthy. Your Google
sign-in is stored in the macOS Keychain. Nothing is sent to an AI client
until you allow that in a separate step.`,
};

/** Changing the version turns AI access off until the user agrees again. */
export const AI_CONSENT = {
  version: "2026-12-24",
  text: `StayHealthy will let the AI client connected to it (such as Claude) read:
  - daily summaries of your steps, active minutes and sleep
  - your paired devices and their last sync time
  - your age, walking goals and progress, once you set them up

These summaries leave this Mac: the AI client sends them to its provider,
whose own privacy terms then apply. Turning access off stops new reads. It
does not remove what was already sent.`,
};

export interface ConsentLog {
  hasAiConsent(): boolean;
  grantAi(): void;
  revokeAi(): void;
  acceptGoogleDisclosure(): void;
}

export function createConsentLog(db: AppDatabase, now: () => Date): ConsentLog {
  const record = (
    kind: "google_disclosure" | "ai",
    action: "granted" | "revoked",
    textVersion: string,
  ) => {
    db.insert(consentEvents)
      .values({ kind, action, textVersion, recordedAt: now().toISOString() })
      .run();
  };
  return {
    hasAiConsent() {
      const latest = db
        .select()
        .from(consentEvents)
        .where(eq(consentEvents.kind, "ai"))
        .orderBy(desc(consentEvents.id))
        .limit(1)
        .get();
      return (
        latest?.action === "granted" &&
        latest.textVersion === AI_CONSENT.version
      );
    },
    grantAi: () => record("ai", "granted", AI_CONSENT.version),
    revokeAi: () => record("ai", "revoked", AI_CONSENT.version),
    acceptGoogleDisclosure: () =>
      record("google_disclosure", "granted", GOOGLE_DISCLOSURE.version),
  };
}
