import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach } from "vitest";
import { type AdviceBase, openAdviceBase } from "../../src/advice-kb/index.js";
import { type ImportItem, saveBatch } from "../../src/advice-kb/store.js";
import { type AppDatabase, openDatabase } from "../../src/db/connection.js";
import { sources } from "../../src/db/schema.js";

export interface TestAdvice {
  folder: string;
  db: AppDatabase;
  advice: AdviceBase;
  now: Date;
  /** Writes a file and returns its path. */
  file(name: string, content: string | Buffer): string;
  /** Saves items under a source, which is created if needed. */
  save(
    source: string,
    ...items: (Partial<ImportItem> & { text: string })[]
  ): void;
}

/** A fresh database and folder for each test in the calling file. */
export function setUpAdvice(): TestAdvice {
  const context = {} as TestAdvice;
  beforeEach(() => {
    const folder = mkdtempSync(join(tmpdir(), "stayhealthy-advice-"));
    const db = openDatabase(join(folder, "data"));
    context.folder = folder;
    context.db = db;
    context.now = new Date("2026-12-24T10:00:00Z");
    context.advice = openAdviceBase(db, () => context.now);
    context.file = (name, content) => {
      const path = join(folder, name);
      writeFileSync(path, content);
      return path;
    };
    context.save = (name, ...items) => {
      const at = context.now.toISOString();
      db.insert(sources)
        .values({
          name,
          type: "file",
          location: "/none",
          addedAt: at,
          syncedAt: at,
        })
        .onConflictDoNothing()
        .run();
      const source = db
        .select()
        .from(sources)
        .where(eq(sources.name, name))
        .get();
      const saved = saveBatch(
        db,
        source?.id ?? 0,
        {
          complete: false,
          items: items.map(({ text, ...item }, index) => ({
            externalId: `${name}-${index}`,
            title: null,
            author: null,
            url: null,
            publishedAt: null,
            attribution: "user_supplied",
            documents: [{ externalId: null, text }],
            ...item,
          })),
        },
        context.now,
      );
      if (!saved.ok) throw new Error(saved.error.message);
    };
  });
  afterEach(() => {
    context.db.$client.close();
    rmSync(context.folder, { recursive: true });
  });
  return context;
}
