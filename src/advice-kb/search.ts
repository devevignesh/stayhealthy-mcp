import { and, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { AppDatabase } from "../db/connection.js";
import { documentGroups, documentLabels, sources } from "../db/schema.js";
import { type Audience, isReadable } from "./access.js";
import {
  findAgeMentions,
  findClinicalTerms,
  TOPICS,
  type Topic,
} from "./labels.js";
import { countSources, normalizeName } from "./sources.js";
import {
  joinDocuments,
  labelledText,
  readDocuments,
  toItemId,
} from "./store.js";

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 25;
/** Longer items are returned as an excerpt. */
const MAX_FULL_TEXT = 4000;
const OPENING_LENGTH = 600;

export interface AdviceQuery {
  text?: string | undefined;
  topic?: Topic | undefined;
  /** Source names. */
  sources?: readonly string[] | undefined;
  limit?: number | undefined;
}

export interface AdviceItem {
  adviceId: string;
  source: string;
  sourceType: "file";
  title: string | null;
  author: string | null;
  url: string | null;
  publishedAt: string | null;
  /** Files are user_supplied: nobody has checked who wrote the text. */
  attribution: "platform" | "user_supplied";
  text: string;
  /** True when the text is only an excerpt. */
  truncated: boolean;
  topics: Topic[];
  /**
   * Automatic hints from the whole text. They are worked out on each read and
   * never stored, because they may describe someone's health.
   */
  ageMentions: string[];
  clinicalTerms: string[];
}

/** One whole item. */
export interface FullAdvice extends AdviceItem {
  /** The separate texts that `text` joins, such as the posts of a thread. */
  documents: string[];
}

export interface AdviceResults {
  /** Best match first. */
  items: AdviceItem[];
  /** False when no item had every word, so these have only some of them. */
  matchedAllWords: boolean;
  /** Counts every match, including those beyond the limit. */
  matchesBySource: { source: string; matches: number }[];
  /** Names in the query that match no readable source. */
  unknownSources: string[];
  /** Enabled sources that AI clients cannot read. */
  sourcesWithoutAccess: number;
}

/** Every read uses this, so a disabled, hidden or private item cannot slip through. */
const isVisible = (audience: Audience) =>
  and(isReadable(audience), eq(documentGroups.hidden, false));

const hasTopic = (topic: Topic) =>
  sql`exists (select 1 from ${documentLabels}
    where ${documentLabels.groupId} = ${documentGroups.id}
      and ${documentLabels.topic} = ${topic})`;

export function searchAdvice(
  db: AppDatabase,
  query: AdviceQuery,
  audience: Audience,
): AdviceResults {
  const names = query.sources?.length
    ? query.sources.map(normalizeName)
    : undefined;
  const words = toWords(query.text ?? "");
  const limit = Math.min(query.limit ?? DEFAULT_LIMIT, MAX_LIMIT);

  const find = (match: string | null, order: SQL) => {
    const matching = and(
      isVisible(audience),
      names && inArray(sources.name, names),
      query.topic && hasTopic(query.topic),
      match === null ? undefined : sql`documents_fts match ${match}`,
    );
    const from = sql`from documents_fts
      join ${documentGroups} on ${documentGroups.id} = documents_fts.rowid
      join ${sources} on ${sources.id} = ${documentGroups.sourceId}
      where ${matching}`;
    const ids = db.all<{ id: number }>(
      sql`select ${documentGroups.id} as id ${from}
        order by ${order} julianday(${documentGroups.publishedAt}) desc nulls last,
          ${documentGroups.id} desc
        limit ${limit}`,
    );
    return { match, from, ids };
  };

  let found =
    words === null
      ? find(null, sql``)
      : find(words.join(" "), sql`bm25(documents_fts),`);
  let matchedAllWords = true;
  if (found.ids.length === 0 && words !== null && words.length > 1) {
    const some = find(
      words.join(" OR "),
      sql`${countWords(words)} desc, bm25(documents_fts),`,
    );
    if (some.ids.length > 0) {
      found = some;
      matchedAllWords = false;
    }
  }
  const { match, from, ids } = found;
  const { enabled, readable } = countSources(db);
  return {
    items: ids.flatMap(({ id }) => {
      const item = readItem(db, eq(documentGroups.id, id), audience);
      if (!item) return [];
      const { documents, ...result } = item;
      return [shorten(db, result, match)];
    }),
    matchedAllWords,
    matchesBySource: db.all(
      sql`select ${sources.name} as source, count(*) as matches ${from}
        group by ${sources.id} order by matches desc, source`,
    ),
    unknownSources: unknownSources(db, names ?? [], audience),
    sourcesWithoutAccess: enabled - readable,
  };
}

export function getAdvice(
  db: AppDatabase,
  adviceId: string,
  audience: Audience,
): FullAdvice | null {
  const id = toItemId(adviceId);
  return id === null ? null : readItem(db, eq(documentGroups.id, id), audience);
}

function readItem(
  db: AppDatabase,
  which: SQL,
  audience: Audience,
): FullAdvice | null {
  const row = db
    .select()
    .from(documentGroups)
    .innerJoin(sources, eq(sources.id, documentGroups.sourceId))
    .where(and(which, isVisible(audience)))
    .get();
  if (!row) return null;
  const { document_groups: group, sources: source } = row;
  const labels = db
    .select({ topic: documentLabels.topic })
    .from(documentLabels)
    .where(eq(documentLabels.groupId, group.id))
    .all();
  const documents = readDocuments(db, group.id);
  const text = joinDocuments(documents);
  const labelled = labelledText(group.title, text);
  return {
    adviceId: String(group.id),
    source: source.name,
    sourceType: source.type,
    title: group.title,
    author: group.author ?? source.author,
    url: group.url ?? source.url,
    publishedAt: group.publishedAt,
    attribution: group.attribution,
    text,
    documents: documents.map((part) => part.text),
    truncated: false,
    topics: TOPICS.filter((name) => labels.some(({ topic }) => topic === name)),
    ageMentions: findAgeMentions(labelled),
    clinicalTerms: findClinicalTerms(labelled),
  };
}

function shorten(
  db: AppDatabase,
  item: AdviceItem,
  match: string | null,
): AdviceItem {
  if (item.text.length <= MAX_FULL_TEXT) return item;
  const text =
    match === null
      ? cut(item.text, OPENING_LENGTH)
      : cut(excerpt(db, item.adviceId, match), MAX_FULL_TEXT);
  return { ...item, text, truncated: true };
}

/** The part of the text with the most matching words, in the original words. */
function excerpt(db: AppDatabase, adviceId: string, match: string): string {
  const row = db.get<{ text: string }>(
    sql`select snippet(documents_fts, 1, '', '', '…', 64) as text
      from documents_fts
      where documents_fts match ${match} and rowid = ${Number(adviceId)}`,
  );
  return row.text;
}

function cut(text: string, length: number): string {
  if (text.length <= length) return text;
  // Does not leave half of a character such as an emoji.
  return `${text.slice(0, length).replace(/[\ud800-\udbff]$/, "")}…`;
}

/** How many of the words an item has. */
const countWords = (words: readonly string[]) =>
  sql`(select count(*) from json_each(${JSON.stringify(words)}) as word
    where exists (select 1 from documents_fts as f
      where f.documents_fts match word.value and f.rowid = documents_fts.rowid))`;

/** Words that say nothing about the subject, such as those in a question. */
const COMMON_WORDS = new Set(
  "a about an and are as at be by can could do does for from how i if in is it me much many my of on or should that the their there this to was what when which will with would you your".split(
    " ",
  ),
);

/**
 * The words to search for. Each is quoted, so nothing typed is read as search
 * syntax. Null means everything.
 */
function toWords(text: string): string[] | null {
  const typed = text.split(/[\s\p{Cc}]+/u).filter((word) => word !== "");
  if (typed.length === 0) return null;
  const words = typed
    .map((word) => ({ word, plain: word.replace(/[^\p{L}\p{N}]/gu, "") }))
    .filter(({ plain }) => plain !== "");
  const useful = words.filter(
    ({ plain }) => !COMMON_WORDS.has(plain.toLowerCase()),
  );
  const quoted = (useful.length > 0 ? useful : words).map(
    ({ word }) => `"${word.replaceAll('"', '""')}"`,
  );
  // An empty phrase matches nothing, as text such as "?!" should.
  return quoted.length > 0 ? [...new Set(quoted)] : ['""'];
}

function unknownSources(
  db: AppDatabase,
  names: readonly string[],
  audience: Audience,
): string[] {
  if (names.length === 0) return [];
  const known = db
    .select({ name: sources.name })
    .from(sources)
    .where(and(inArray(sources.name, [...names]), isReadable(audience)))
    .all();
  return names.filter((name) => !known.some((source) => source.name === name));
}
