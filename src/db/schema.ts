import {
  integer,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

/** Append-only history. The newest row of a kind is its current state. */
export const consentEvents = sqliteTable("consent_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind", { enum: ["google_disclosure", "ai"] }).notNull(),
  action: text("action", { enum: ["granted", "revoked"] }).notNull(),
  textVersion: text("text_version").notNull(),
  recordedAt: text("recorded_at").notNull(),
});

/** One row per kind of data and local calendar day. */
export const dailyData = sqliteTable(
  "daily_data",
  {
    metric: text("metric").notNull(),
    date: text("date").notNull(),
    status: text("status", {
      enum: ["recorded", "in_progress", "not_worn", "not_synced", "no_record"],
    }).notNull(),
    value: text("value", { mode: "json" }),
    /** The device had uploaded the whole day when it was fetched. */
    complete: integer("complete", { mode: "boolean" }).notNull(),
    fetchedAt: text("fetched_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.metric, table.date] })],
);
