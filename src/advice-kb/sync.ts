import { eq } from "drizzle-orm";
import { type AppDatabase, eraseDeleted } from "../db/connection.js";
import { sources } from "../db/schema.js";
import { ok, type Result } from "../shared/result.js";
import { readAdviceFile } from "./file-import.js";
import { findSource } from "./sources.js";
import { type AdviceError, type ImportCounts, saveBatch } from "./store.js";

export interface SyncReport {
  sources: { name: string; result: Result<ImportCounts, AdviceError> }[];
  /** False if another program keeps replaced text in the database's log. */
  erased: boolean;
}

/** Reads the named source again, or every enabled one. */
export function syncSources(
  db: AppDatabase,
  name: string | undefined,
  now: Date,
): Result<SyncReport, AdviceError> {
  let chosen: (typeof sources.$inferSelect)[];
  if (name === undefined) {
    chosen = db
      .select()
      .from(sources)
      .where(eq(sources.enabled, true))
      .orderBy(sources.name)
      .all();
  } else {
    const source = findSource(db, name);
    if (!source.ok) return source;
    chosen = [source.value];
  }

  const reports = chosen.map((source) => {
    const batch = readAdviceFile(source.location);
    const result = batch.ok
      ? saveBatch(db, source.id, batch.value, now)
      : batch;
    return { name: source.name, result };
  });
  const replaced = reports.some(
    ({ result }) =>
      result.ok && result.value.updated + result.value.removed > 0,
  );
  return ok({ sources: reports, erased: !replaced || eraseDeleted(db) });
}
