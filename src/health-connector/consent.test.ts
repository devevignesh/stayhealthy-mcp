import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type AppDatabase, openDatabase } from "../db/connection.js";
import { consentEvents } from "../db/schema.js";
import { AI_CONSENT, createConsentLog, GOOGLE_DISCLOSURE } from "./consent.js";

const NOW = new Date("2026-12-24T10:00:00.000Z");

let directory: string;
let db: AppDatabase;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "stayhealthy-consent-"));
  db = openDatabase(directory);
});
afterEach(() => {
  db.$client.close();
  rmSync(directory, { recursive: true });
});

describe("consent log", () => {
  it("is off by default", () => {
    expect(createConsentLog(db, () => NOW).hasAiConsent()).toBe(false);
  });

  it("follows the latest change, even one made by another process", () => {
    const server = createConsentLog(db, () => NOW);
    const otherDb = openDatabase(directory);
    const cli = createConsentLog(otherDb, () => NOW);

    cli.grantAi();
    expect(server.hasAiConsent()).toBe(true);
    cli.revokeAi();
    expect(server.hasAiConsent()).toBe(false);
    otherDb.$client.close();
  });

  it("keeps every change with its time and text version", () => {
    const consent = createConsentLog(db, () => NOW);
    consent.acceptGoogleDisclosure();
    consent.grantAi();
    consent.revokeAi();

    const recordedAt = NOW.toISOString();
    expect(db.select().from(consentEvents).all()).toEqual([
      {
        id: 1,
        kind: "google_disclosure",
        action: "granted",
        textVersion: GOOGLE_DISCLOSURE.version,
        recordedAt,
      },
      {
        id: 2,
        kind: "ai",
        action: "granted",
        textVersion: AI_CONSENT.version,
        recordedAt,
      },
      {
        id: 3,
        kind: "ai",
        action: "revoked",
        textVersion: AI_CONSENT.version,
        recordedAt,
      },
    ]);
  });

  it("does not treat the Google disclosure as AI consent", () => {
    const consent = createConsentLog(db, () => NOW);
    consent.acceptGoogleDisclosure();
    expect(consent.hasAiConsent()).toBe(false);
  });

  it("needs a new grant after the consent text changes", () => {
    db.insert(consentEvents)
      .values({
        kind: "ai",
        action: "granted",
        textVersion: "older",
        recordedAt: NOW.toISOString(),
      })
      .run();
    expect(createConsentLog(db, () => NOW).hasAiConsent()).toBe(false);
  });
});
