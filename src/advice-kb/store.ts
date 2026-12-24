import { and, eq, inArray, ne } from "drizzle-orm";
import type { AppDatabase } from "../db/connection.js";
import {
  documentGroups,
  documentLabels,
  documents,
  sources,
} from "../db/schema.js";
import { err, ok, type Result } from "../shared/result.js";
import { TOPIC_RULES_VERSION, topicsIn } from "./labels.js";

export const MAX_ITEM_CHARACTERS = 50_000;

/** The message is for the terminal. It may name a file or an entry in it. */
export interface AdviceError {
  code:
    | "source_not_found"
    | "name_taken"
    | "invalid_name"
    | "file_unreadable"
    | "unsupported_file"
    | "invalid_format"
    | "item_too_large";
  message: string;
}

export function adviceError(code: AdviceError["code"], message: string) {
  return err<AdviceError>({ code, message });
}

export interface ImportItem {
  /** Matches the item when its source is imported again. */
  externalId: string;
  title: string | null;
  author: string | null;
  url: string | null;
  publishedAt: string | null;
  attribution: "platform" | "user_supplied";
  documents: { externalId: string | null; text: string }[];
}

export interface ImportBatch {
  items: ImportItem[];
  /** True when stored items missing from the batch should be deleted. */
  complete: boolean;
}

export interface ImportCounts {
  added: number;
  updated: number;
  unchanged: number;
  removed: number;
}

/** Null for anything that cannot be an item's ID. */
export const toItemId = (adviceId: string): number | null =>
  /^[1-9]\d{0,14}$/.test(adviceId) ? Number(adviceId) : null;

class Rollback extends Error {}

/** Undoes every change if the work returns an error or throws. */
export function inTransaction<T, E>(
  db: AppDatabase,
  work: () => Result<T, E>,
): Result<T, E> {
  let result: Result<T, E> | undefined;
  try {
    db.$client
      .transaction(() => {
        result = work();
        if (!result.ok) throw new Rollback();
      })
      .immediate();
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }
  if (result === undefined) throw new Error("The transaction did not run.");
  return result;
}

/** The only way imported text gets into the database. */
export function saveBatch(
  db: AppDatabase,
  sourceId: number,
  batch: ImportBatch,
  now: Date,
): Result<ImportCounts, AdviceError> {
  for (const item of batch.items) {
    const size = item.documents.reduce((sum, { text }) => sum + text.length, 0);
    if (size > MAX_ITEM_CHARACTERS) {
      return adviceError(
        "item_too_large",
        `Item "${item.externalId}" has ${size} characters. The limit is ${MAX_ITEM_CHARACTERS}.`,
      );
    }
  }
  return inTransaction(db, () => {
    const counts = { added: 0, updated: 0, unchanged: 0, removed: 0 };
    const source = db
      .update(sources)
      .set({ syncedAt: now.toISOString() })
      .where(eq(sources.id, sourceId))
      .run();
    if (source.changes === 0) {
      return adviceError("source_not_found", "The source no longer exists.");
    }
    for (const item of batch.items) {
      counts[saveItem(db, sourceId, item, now)] += 1;
    }
    if (batch.complete) {
      const kept = new Set(batch.items.map((item) => item.externalId));
      const gone = db
        .select({
          id: documentGroups.id,
          externalId: documentGroups.externalId,
        })
        .from(documentGroups)
        .where(eq(documentGroups.sourceId, sourceId))
        .all()
        .filter(({ externalId }) => !kept.has(externalId));
      deleteItems(
        db,
        gone.map(({ id }) => id),
      );
      counts.removed = gone.length;
    }
    return ok(counts);
  });
}

function saveItem(
  db: AppDatabase,
  sourceId: number,
  item: ImportItem,
  now: Date,
): "added" | "updated" | "unchanged" {
  const { externalId, documents: parts, ...details } = item;
  const stored = db
    .select()
    .from(documentGroups)
    .where(
      and(
        eq(documentGroups.sourceId, sourceId),
        eq(documentGroups.externalId, externalId),
      ),
    )
    .get();
  if (stored && isSame(db, stored, item)) return "unchanged";

  let id = stored?.id;
  if (id === undefined) {
    id = db
      .insert(documentGroups)
      .values({ sourceId, externalId, ...details })
      .returning({ id: documentGroups.id })
      .get().id;
  } else {
    db.update(documentGroups)
      .set(details)
      .where(eq(documentGroups.id, id))
      .run();
    db.delete(documents).where(eq(documents.groupId, id)).run();
    removeFromIndex(db, id);
  }
  for (const [position, part] of parts.entries()) {
    db.insert(documents)
      .values({
        groupId: id,
        position,
        externalId: part.externalId,
        text: part.text,
        fetchedAt: now.toISOString(),
      })
      .run();
  }
  const text = joinDocuments(parts);
  db.$client
    .prepare("INSERT INTO documents_fts (rowid, title, text) VALUES (?, ?, ?)")
    .run(id, item.title ?? "", text);
  saveTopics(db, id, item.title, text);
  return stored ? "updated" : "added";
}

function isSame(
  db: AppDatabase,
  stored: typeof documentGroups.$inferSelect,
  item: ImportItem,
): boolean {
  const parts = db
    .select({ externalId: documents.externalId, text: documents.text })
    .from(documents)
    .where(eq(documents.groupId, stored.id))
    .orderBy(documents.position)
    .all();
  return (
    stored.title === item.title &&
    stored.author === item.author &&
    stored.url === item.url &&
    stored.publishedAt === item.publishedAt &&
    stored.attribution === item.attribution &&
    parts.length === item.documents.length &&
    parts.every(
      (part, index) =>
        part.text === item.documents[index]?.text &&
        part.externalId === item.documents[index]?.externalId,
    )
  );
}

/** Titles count too, because they often name the topic. */
export const labelledText = (title: string | null, text: string) =>
  `${title ?? ""}\n\n${text}`;

function saveTopics(
  db: AppDatabase,
  groupId: number,
  title: string | null,
  text: string,
): void {
  db.delete(documentLabels).where(eq(documentLabels.groupId, groupId)).run();
  for (const topic of topicsIn(labelledText(title, text))) {
    db.insert(documentLabels).values({ groupId, topic }).run();
  }
  db.update(documentGroups)
    .set({ topicRules: TOPIC_RULES_VERSION })
    .where(eq(documentGroups.id, groupId))
    .run();
}

/** Redoes topics that were saved by an earlier version of the rules. */
export function refreshTopics(db: AppDatabase): void {
  const outdated = () =>
    db
      .select({ id: documentGroups.id, title: documentGroups.title })
      .from(documentGroups)
      .where(ne(documentGroups.topicRules, TOPIC_RULES_VERSION))
      .all();
  // Most starts have nothing to do and should not lock the database.
  if (outdated().length === 0) return;
  inTransaction(db, () => {
    for (const { id, title } of outdated()) {
      saveTopics(db, id, title, readText(db, id));
    }
    return ok(null);
  });
}

export function readText(db: AppDatabase, groupId: number): string {
  return joinDocuments(
    db
      .select({ text: documents.text })
      .from(documents)
      .where(eq(documents.groupId, groupId))
      .orderBy(documents.position)
      .all(),
  );
}

/** The text of an item as it is searched and measured. */
function joinDocuments(parts: readonly { text: string }[]): string {
  return parts.map(({ text }) => text).join("\n\n");
}

/** Foreign keys do not reach the search index, so it is cleared here. */
export function deleteItems(db: AppDatabase, ids: readonly number[]): void {
  for (const id of ids) removeFromIndex(db, id);
  for (let start = 0; start < ids.length; start += 500) {
    db.delete(documentGroups)
      .where(inArray(documentGroups.id, ids.slice(start, start + 500)))
      .run();
  }
}

function removeFromIndex(db: AppDatabase, id: number): void {
  db.$client.prepare("DELETE FROM documents_fts WHERE rowid = ?").run(id);
}
