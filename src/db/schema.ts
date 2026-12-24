import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** Append-only history. The newest row of a kind is its current state. */
export const consentEvents = sqliteTable("consent_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind", { enum: ["google_disclosure", "ai"] }).notNull(),
  action: text("action", { enum: ["granted", "revoked"] }).notNull(),
  textVersion: text("text_version").notNull(),
  recordedAt: text("recorded_at").notNull(),
});
