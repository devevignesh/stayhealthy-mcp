import { eq } from "drizzle-orm";
import { type AppDatabase, eraseDeleted } from "../db/connection.js";
import { documentGroups, sourceAccessEvents, sources } from "../db/schema.js";
import { inTransaction } from "../db/transaction.js";
import { ok, type Result } from "../shared/result.js";
import { SOURCE_ACCESS } from "./access.js";
import { findSource } from "./sources.js";
import { type AdviceError, deleteItems, toItemId } from "./store.js";

export function setEnabled(
  db: AppDatabase,
  name: string,
  enabled: boolean,
): Result<null, AdviceError> {
  const source = findSource(db, name);
  if (!source.ok) return source;
  db.update(sources)
    .set({ enabled })
    .where(eq(sources.id, source.value.id))
    .run();
  return ok(null);
}

/** Returns false if there is no such item. */
export function setHidden(
  db: AppDatabase,
  adviceId: string,
  hidden: boolean,
): boolean {
  const id = toItemId(adviceId);
  if (id === null) return false;
  const updated = db
    .update(documentGroups)
    .set({ hidden })
    .where(eq(documentGroups.id, id))
    .run();
  return updated.changes > 0;
}

export interface Removal {
  items: number;
  /** False if another program keeps deleted text in the database's log. */
  erased: boolean;
}

export function removeSource(
  db: AppDatabase,
  name: string,
): Result<Removal, AdviceError> {
  const removed = inTransaction(db, () => {
    const source = findSource(db, name);
    if (!source.ok) return source;
    const items = db
      .select({ id: documentGroups.id })
      .from(documentGroups)
      .where(eq(documentGroups.sourceId, source.value.id))
      .all();
    deleteItems(
      db,
      items.map(({ id }) => id),
    );
    db.delete(sources).where(eq(sources.id, source.value.id)).run();
    return ok(items.length);
  });
  return removed.ok
    ? ok({ items: removed.value, erased: eraseDeleted(db) })
    : removed;
}

/** Adds to the history. The newest entry decides. */
export function setAiAccess(
  db: AppDatabase,
  name: string,
  allowed: boolean,
  now: Date,
): Result<null, AdviceError> {
  const source = findSource(db, name);
  if (!source.ok) return source;
  db.insert(sourceAccessEvents)
    .values({
      sourceId: source.value.id,
      action: allowed ? "granted" : "revoked",
      textVersion: SOURCE_ACCESS.version,
      recordedAt: now.toISOString(),
    })
    .run();
  return ok(null);
}
