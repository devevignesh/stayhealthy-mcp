import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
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

/** Where the user's advice comes from. */
export const sources = sqliteTable("sources", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull().unique(),
  type: text("type", { enum: ["file"] }).notNull(),
  /** Used for items that name no author or link of their own. */
  author: text("author"),
  url: text("url"),
  /** The file's absolute path. */
  location: text("location").notNull(),
  enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  addedAt: text("added_at").notNull(),
  syncedAt: text("synced_at").notNull(),
});

/** Append-only history. A source's newest row is its current AI access. */
export const sourceAccessEvents = sqliteTable("source_access_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sourceId: integer("source_id")
    .notNull()
    .references(() => sources.id, { onDelete: "cascade" }),
  action: text("action", { enum: ["granted", "revoked"] }).notNull(),
  textVersion: text("text_version").notNull(),
  recordedAt: text("recorded_at").notNull(),
});

/** Advice items. The ID is never reused, because goals refer to it. */
export const documentGroups = sqliteTable(
  "document_groups",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    sourceId: integer("source_id")
      .notNull()
      .references(() => sources.id, { onDelete: "cascade" }),
    /** Matches the item in its source when it is synced again. */
    externalId: text("external_id").notNull(),
    title: text("title"),
    author: text("author"),
    url: text("url"),
    publishedAt: text("published_at"),
    attribution: text("attribution", {
      enum: ["platform", "user_supplied"],
    }).notNull(),
    hidden: integer("hidden", { mode: "boolean" }).notNull().default(false),
    /** The version of the topic rules used. Zero means none yet. */
    topicRules: integer("topic_rules").notNull().default(0),
  },
  (table) => [
    uniqueIndex("document_groups_source_item").on(
      table.sourceId,
      table.externalId,
    ),
  ],
);

/** Original text, exactly as imported. */
export const documents = sqliteTable(
  "documents",
  {
    groupId: integer("group_id")
      .notNull()
      .references(() => documentGroups.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    externalId: text("external_id"),
    text: text("text").notNull(),
    fetchedAt: text("fetched_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.groupId, table.position] })],
);

export const documentLabels = sqliteTable(
  "document_labels",
  {
    groupId: integer("group_id")
      .notNull()
      .references(() => documentGroups.id, { onDelete: "cascade" }),
    topic: text("topic").notNull(),
  },
  (table) => [primaryKey({ columns: [table.groupId, table.topic] })],
);

/** At most one row, because StayHealthy is for one person. */
export const profile = sqliteTable("profile", {
  id: integer("id").primaryKey(),
  birthYear: integer("birth_year").notNull(),
  sex: text("sex", { enum: ["female", "male", "other"] }),
  /** Null means the safety question was not answered. */
  needsClinicianAdvice: integer("needs_clinician_advice", { mode: "boolean" }),
  updatedAt: text("updated_at").notNull(),
});

/** Goals and proposals. Only the status and dates ever change. */
export const goals = sqliteTable(
  "goals",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    status: text("status", {
      enum: [
        "proposed",
        "active",
        "completed",
        "cancelled",
        "rejected",
        "expired",
      ],
    }).notNull(),
    /** The daily steps the advice names. */
    adviceTarget: integer("advice_target").notNull(),
    baselineSteps: integer("baseline_steps").notNull(),
    baselineDays: integer("baseline_days").notNull(),
    weeklyTargets: text("weekly_targets", { mode: "json" })
      .$type<number[]>()
      .notNull(),
    warnings: text("warnings", { mode: "json" }).$type<string[]>().notNull(),
    proposedAt: text("proposed_at").notNull(),
    /** Local days. Empty until the goal is approved. */
    startDate: text("start_date"),
    endDate: text("end_date"),
    /** The local day the goal was cancelled. */
    cancelledOn: text("cancelled_on"),
  },
  (table) => [
    uniqueIndex("goals_one_active")
      .on(table.status)
      .where(sql`${table.status} = 'active'`),
  ],
);

/** What a goal quotes. SQLite deletes it together with the advice item. */
export const goalAdvice = sqliteTable(
  "goal_advice",
  {
    goalId: integer("goal_id")
      .primaryKey()
      .references(() => goals.id, { onDelete: "cascade" }),
    adviceId: integer("advice_id")
      .notNull()
      .references(() => documentGroups.id, { onDelete: "cascade" }),
    source: text("source").notNull(),
    targetQuote: text("target_quote").notNull(),
    ageMin: integer("age_min"),
    ageMax: integer("age_max"),
    ageQuote: text("age_quote"),
    /** Shows whether the item changed since the proposal. */
    fingerprint: text("fingerprint").notNull(),
  },
  (table) => [index("goal_advice_item").on(table.adviceId)],
);

// The search index, documents_fts, is created in its migration. Drizzle cannot
// describe it. Its rowid is the advice item's ID.
