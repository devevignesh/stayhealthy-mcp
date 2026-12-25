import type { AppDatabase } from "../db/connection.js";
import type { Audience } from "./access.js";
import { removeSource, setAiAccess, setEnabled, setHidden } from "./manage.js";
import { type AdviceQuery, getAdvice, searchAdvice } from "./search.js";
import {
  addFileSource,
  countSources,
  describeSource,
  listSources,
  type NewFileSource,
} from "./sources.js";
import { refreshTopics } from "./store.js";
import { syncSources } from "./sync.js";

export { type Audience, SOURCE_ACCESS } from "./access.js";
export { TOPICS, type Topic } from "./labels.js";
export type {
  AdviceItem,
  AdviceQuery,
  AdviceResults,
  FullAdvice,
} from "./search.js";
export type { SourceSummary } from "./sources.js";
export type { AdviceError, ImportCounts } from "./store.js";
export type { SyncReport } from "./sync.js";

export type AdviceBase = ReturnType<typeof openAdviceBase>;

/** Advice from the user's own sources. Needs no health tracker or network. */
export function openAdviceBase(db: AppDatabase, now: () => Date) {
  refreshTopics(db);
  return {
    addFile: (source: NewFileSource) => addFileSource(db, source, now()),
    listSources: (audience: Audience) => listSources(db, audience),
    countSources: () => countSources(db),
    findSource: (name: string) => describeSource(db, name),
    /** Reads one source again, or every enabled one. */
    sync: (name?: string) => syncSources(db, name, now()),
    setEnabled: (name: string, enabled: boolean) =>
      setEnabled(db, name, enabled),
    setAiAccess: (name: string, allowed: boolean) =>
      setAiAccess(db, name, allowed, now()),
    /** Deletes the source and all its text. */
    remove: (name: string) => removeSource(db, name),
    setHidden: (adviceId: string, hidden: boolean) =>
      setHidden(db, adviceId, hidden),
    search: (query: AdviceQuery, audience: Audience) =>
      searchAdvice(db, query, audience),
    get: (adviceId: string, audience: Audience) =>
      getAdvice(db, adviceId, audience),
  };
}
