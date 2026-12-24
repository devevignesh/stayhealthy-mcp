import { and, eq, type SQL, sql } from "drizzle-orm";
import { sourceAccessEvents, sources } from "../db/schema.js";

/** Changing the version turns access off until the user agrees again. */
export const SOURCE_ACCESS = {
  version: "2026-12-24",
  text: `StayHealthy will let the AI client connected to it (such as Claude) read this
source's name, author, links and full text.

The text leaves this Mac: the AI client sends it to its provider, whose own
privacy terms then apply. Turning access off stops new reads. It does not
remove what was already sent. Your health data has a separate setting.`,
};

/** Who is asking. AI clients only see sources the user opened to them. */
export type Audience = "cli" | "ai";

/** True for a source whose newest access change agrees to the current text. */
export const hasAiAccess: SQL<number> = sql<number>`coalesce((
  select ${sourceAccessEvents.action} = 'granted'
    and ${sourceAccessEvents.textVersion} = ${SOURCE_ACCESS.version}
  from ${sourceAccessEvents}
  where ${sourceAccessEvents.sourceId} = ${sources.id}
  order by ${sourceAccessEvents.id} desc limit 1), 0)`;

/** Every read of a source or its items uses this. */
export const isReadable = (audience: Audience) =>
  and(eq(sources.enabled, true), audience === "ai" ? hasAiAccess : undefined);
