import {
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  rmdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { PROJECT_ROOT } from "../shared/project.js";
import { SetupError } from "../shared/setup-error.js";
import * as schema from "./schema.js";

export type AppDatabase = ReturnType<typeof openDatabase>;

const DATABASE_FILE = "stayhealthy.db";
const OWN_FILES = ["", "-wal", "-shm", "-journal"].map(
  (suffix) => DATABASE_FILE + suffix,
);
const BUSY_TIMEOUT_MS = 5000;

const migrationsFolder = join(PROJECT_ROOT, "src/db/migrations");

export function dataDirectory(env: NodeJS.ProcessEnv): string {
  const override = env.STAYHEALTHY_HOME;
  if (!override) return join(homedir(), ".stayhealthy");
  if (!isAbsolute(override)) {
    throw new SetupError("STAYHEALTHY_HOME must be an absolute path.");
  }
  return resolve(override);
}

/** Opens the database, creating and migrating it if needed. */
export function openDatabase(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if ((statSync(directory).mode & 0o077) !== 0) {
    throw new SetupError(
      `Other users can access ${directory}. Make it private with chmod 700, or choose another folder.`,
    );
  }
  const file = join(directory, DATABASE_FILE);
  // SQLite would create it readable by others. Its WAL files copy this mode.
  closeSync(openSync(file, "a", 0o600));

  const client = new Database(file, { timeout: BUSY_TIMEOUT_MS });
  try {
    return migrated(client);
  } catch (error) {
    client.close();
    if (!isDamaged(error)) throw error;
    throw new SetupError(
      `The database in ${directory} is damaged. To start over, run: npm run cli -- data delete-all`,
    );
  }
}

function migrated(client: Database.Database) {
  client.pragma("journal_mode = WAL");
  // Without this, deleted text stays readable in the file.
  client.pragma("secure_delete = ON");
  const db = drizzle(client, { schema });
  try {
    migrate(db, { migrationsFolder });
  } catch {
    // The CLI and server may both have tried. If the other won, this is a no-op.
    migrate(db, { migrationsFolder });
  }
  return db;
}

/**
 * Clears deleted text out of the write-ahead log too. Returns false if another
 * program is using the database, whose exit then finishes the job.
 */
export function eraseDeleted(db: AppDatabase): boolean {
  return db.$client.pragma("wal_checkpoint(TRUNCATE)", { simple: true }) === 0;
}

const isDamaged = (error: unknown) =>
  error instanceof Database.SqliteError &&
  /^SQLITE_(CORRUPT|NOTADB)/.test(error.code);

/**
 * Lists StayHealthy's files. Throws if the folder is a link or holds anything
 * else, because StayHealthy may not have created it.
 */
export function listDataFiles(directory: string): string[] {
  const found = lstatSync(directory, { throwIfNoEntry: false });
  if (!found) return [];
  if (!found.isDirectory()) {
    throw new SetupError(
      `${directory} is not a folder StayHealthy created. Nothing was deleted.`,
    );
  }
  const entries = readdirSync(directory, { withFileTypes: true });
  const other = entries.filter(
    (entry) => !entry.isFile() || !OWN_FILES.includes(entry.name),
  );
  if (other.length > 0) {
    throw new SetupError(
      `${directory} also contains ${other.map((entry) => entry.name).join(", ")}, which StayHealthy did not create. Move that out, then try again. Nothing was deleted.`,
    );
  }
  return entries.map((entry) => entry.name);
}

/** Deletes StayHealthy's own files, then the folder. Never recursive. */
export function deleteDataDirectory(directory: string): void {
  const files = listDataFiles(directory);
  if (files.length === 0) return;
  if (files.includes(DATABASE_FILE)) {
    emptyDatabase(join(directory, DATABASE_FILE));
  }
  // A server that stops now can delete its own extra files first.
  for (const file of files) rmSync(join(directory, file), { force: true });
  try {
    rmdirSync(directory);
  } catch {
    throw new SetupError(
      `The health data is deleted, but ${directory} could not be removed. Quit Claude, then run this command again.`,
    );
  }
}

/** A running server keeps a deleted file open, so its rows must go first. */
function emptyDatabase(file: string): void {
  let client: Database.Database | undefined;
  try {
    client = new Database(file, { timeout: BUSY_TIMEOUT_MS });
    client.pragma("foreign_keys = OFF");
    const tables = client
      .prepare<[], { name: string }>(
        // A search index's internal tables are emptied through the index.
        "SELECT name FROM pragma_table_list WHERE schema = 'main' AND type IN ('table', 'virtual') AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle_%'",
      )
      .all();
    const statements = tables.map(({ name }) => `DELETE FROM "${name}";`);
    client.exec(`BEGIN IMMEDIATE; ${statements.join(" ")} COMMIT;`);
  } catch (error) {
    // A damaged database cannot be emptied, but must still be deleted.
    if (!isDamaged(error)) {
      throw new SetupError(
        "Another program is using the health data. Quit Claude and any database viewer, then run this command again.",
      );
    }
  } finally {
    client?.close();
  }
}
