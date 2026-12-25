import { count, eq } from "drizzle-orm";
import type { AppDatabase } from "../db/connection.js";
import { documentGroups, documentLabels, sources } from "../db/schema.js";
import { inTransaction } from "../db/transaction.js";
import { ok, type Result } from "../shared/result.js";
import { type Audience, hasAiAccess, isReadable } from "./access.js";
import { nameFromFile, readAdviceFile } from "./file-import.js";
import { TOPICS, type Topic } from "./labels.js";
import {
  type AdviceError,
  adviceError,
  type ImportCounts,
  saveBatch,
} from "./store.js";

export interface NewFileSource {
  /** An absolute path. */
  path: string;
  name?: string | undefined;
  author?: string | undefined;
  url?: string | undefined;
}

export interface SourceSummary {
  name: string;
  type: "file";
  author: string | null;
  url: string | null;
  location: string;
  /** Includes hidden items. */
  items: number;
  /** The IDs of hidden items. */
  hidden: string[];
  /** The topics of items that are not hidden. */
  topics: Topic[];
  syncedAt: string;
  enabled: boolean;
  aiAccess: boolean;
}

/** macOS and a keyboard can spell the same accented name differently. */
export const normalizeName = (name: string) => name.trim().normalize("NFC");

export function addFileSource(
  db: AppDatabase,
  { path, author, url, ...options }: NewFileSource,
  now: Date,
): Result<{ name: string; counts: ImportCounts }, AdviceError> {
  const name = normalizeName(options.name ?? nameFromFile(path));
  if (name === "" || name.length > 100 || /\p{Cc}/u.test(name)) {
    return adviceError(
      "invalid_name",
      "A source name must have 1 to 100 characters on one line. Choose one with --name.",
    );
  }
  const batch = readAdviceFile(path);
  if (!batch.ok) return batch;

  return inTransaction(db, () => {
    const taken = db.select().from(sources).where(eq(sources.name, name)).get();
    if (taken) {
      return adviceError(
        "name_taken",
        `A source named "${name}" already exists. Choose another name with --name.`,
      );
    }
    const at = now.toISOString();
    const { id } = db
      .insert(sources)
      .values({
        name,
        type: "file",
        author: author?.trim() || null,
        url: url ?? null,
        location: path,
        addedAt: at,
        syncedAt: at,
      })
      .returning({ id: sources.id })
      .get();
    const saved = saveBatch(db, id, batch.value, now);
    return saved.ok ? ok({ name, counts: saved.value }) : saved;
  });
}

/** AI clients get only the sources they can read. The terminal gets all. */
export function listSources(
  db: AppDatabase,
  audience: Audience,
): SourceSummary[] {
  const hidden = db
    .select({ id: documentGroups.id, sourceId: documentGroups.sourceId })
    .from(documentGroups)
    .where(eq(documentGroups.hidden, true))
    .orderBy(documentGroups.id)
    .all();
  const labels = db
    .selectDistinct({
      sourceId: documentGroups.sourceId,
      topic: documentLabels.topic,
    })
    .from(documentLabels)
    .innerJoin(documentGroups, eq(documentGroups.id, documentLabels.groupId))
    .where(eq(documentGroups.hidden, false))
    .all();
  return db
    .select({
      id: sources.id,
      name: sources.name,
      type: sources.type,
      author: sources.author,
      url: sources.url,
      location: sources.location,
      items: count(documentGroups.id),
      syncedAt: sources.syncedAt,
      enabled: sources.enabled,
      aiAccess: hasAiAccess,
    })
    .from(sources)
    .leftJoin(documentGroups, eq(documentGroups.sourceId, sources.id))
    .where(audience === "ai" ? isReadable(audience) : undefined)
    .groupBy(sources.id)
    .orderBy(sources.name)
    .all()
    .map(({ id, aiAccess, ...source }) => ({
      ...source,
      aiAccess: aiAccess === 1,
      hidden: hidden
        .filter(({ sourceId }) => sourceId === id)
        .map((item) => String(item.id)),
      topics: TOPICS.filter((name) =>
        labels.some(({ sourceId, topic }) => sourceId === id && topic === name),
      ),
    }));
}

/** Counts enabled sources, and those of them AI clients can read. */
export function countSources(db: AppDatabase): {
  enabled: number;
  readable: number;
} {
  const total = (audience: Audience) =>
    db.select({ n: count() }).from(sources).where(isReadable(audience)).get()
      ?.n ?? 0;
  return { enabled: total("cli"), readable: total("ai") };
}

export function findSource(
  db: AppDatabase,
  name: string,
): Result<typeof sources.$inferSelect, AdviceError> {
  const source = db
    .select()
    .from(sources)
    .where(eq(sources.name, normalizeName(name)))
    .get();
  return source
    ? ok(source)
    : adviceError("source_not_found", `No source is named "${name}".`);
}

export function describeSource(
  db: AppDatabase,
  name: string,
): Result<SourceSummary, AdviceError> {
  const source = findSource(db, name);
  if (!source.ok) return source;
  const summary = listSources(db, "cli").find(
    (one) => one.name === source.value.name,
  );
  if (!summary) throw new Error("The source list is missing a source.");
  return ok(summary);
}
