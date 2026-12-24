import type { AppDatabase } from "../db/connection.js";
import { type AdviceQuery, getAdvice, searchAdvice } from "./search.js";
import { addFileSource, listSources, type NewFileSource } from "./sources.js";
import { refreshTopics } from "./store.js";
import { syncSources } from "./sync.js";

export { TOPICS, type Topic } from "./labels.js";
export type { AdviceItem, AdviceQuery, AdviceResults } from "./search.js";
export type { SourceSummary } from "./sources.js";
export type { AdviceError, ImportCounts } from "./store.js";
export type { SyncReport } from "./sync.js";

export type AdviceBase = ReturnType<typeof openAdviceBase>;

/** Advice from the user's own sources. Needs no health tracker or network. */
export function openAdviceBase(db: AppDatabase, now: () => Date) {
  refreshTopics(db);
  return {
    addFile: (source: NewFileSource) => addFileSource(db, source, now()),
    listSources: () => listSources(db),
    /** Reads one source again, or every enabled one. */
    sync: (name?: string) => syncSources(db, name, now()),
    search: (query: AdviceQuery) => searchAdvice(db, query),
    get: (adviceId: string) => getAdvice(db, adviceId),
  };
}
