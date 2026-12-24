import { closeSync, mkdirSync, openSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { PROJECT_ROOT } from "../shared/project.js";
import { SetupError } from "../shared/setup-error.js";
import * as schema from "./schema.js";

export type AppDatabase = ReturnType<typeof openDatabase>;

const BUSY_TIMEOUT_MS = 5000;

const migrationsFolder = join(PROJECT_ROOT, "src/db/migrations");

export function dataDirectory(env: NodeJS.ProcessEnv): string {
  const override = env.STAYHEALTHY_HOME;
  if (!override) return join(homedir(), ".stayhealthy");
  if (!isAbsolute(override)) {
    throw new SetupError("STAYHEALTHY_HOME must be an absolute path.");
  }
  return override;
}

/** Opens the database, creating and migrating it if needed. */
export function openDatabase(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if ((statSync(directory).mode & 0o077) !== 0) {
    throw new SetupError(
      `Other users can access ${directory}. Make it private with chmod 700, or choose another folder.`,
    );
  }
  const file = join(directory, "stayhealthy.db");
  // SQLite would create it readable by others. Its WAL files copy this mode.
  closeSync(openSync(file, "a", 0o600));

  const client = new Database(file, { timeout: BUSY_TIMEOUT_MS });
  client.pragma("journal_mode = WAL");
  const db = drizzle(client, { schema });
  try {
    migrate(db, { migrationsFolder });
  } catch {
    // The CLI and server may both have tried. If the other won, this is a no-op.
    migrate(db, { migrationsFolder });
  }
  return db;
}
