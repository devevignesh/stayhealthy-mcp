import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { GoogleClient } from "../health-connector/index.js";
import { SetupError } from "../shared/setup-error.js";

/** An OAuth client file, as downloaded from the Google Cloud console. */
export interface ClientFile {
  path: string;
  client: GoogleClient;
  projectId: string | null;
}

/** Changes when a file is replaced, so a new download is told from an old one. */
type FileVersion = string;

export interface Downloads {
  /** The newest usable client file. */
  newest(ignore?: ReadonlySet<FileVersion>): ClientFile | null;
  versions(): Set<FileVersion>;
}

const FILE_NAME = /^client_secret.*\.json$/i;

const clientFileSchema = z.object({
  installed: z.object({
    client_id: z.string().min(1),
    client_secret: z.string().min(1),
    project_id: z.string().min(1).optional(),
  }),
});

function parseClientFile(path: string): ClientFile | null {
  try {
    const { installed } = clientFileSchema.parse(
      JSON.parse(readFileSync(path, "utf8")),
    );
    return {
      path,
      client: {
        clientId: installed.client_id,
        clientSecret: installed.client_secret,
      },
      projectId: installed.project_id ?? null,
    };
  } catch {
    // The original error is dropped in case it quotes the secret.
    return null;
  }
}

export function readClientFile(path: string): ClientFile {
  const file = parseClientFile(path);
  if (file) return file;
  throw new SetupError(
    `${path} is not a Google OAuth client file for a Desktop app. Create a client with the type Desktop app and download its JSON.`,
  );
}

export function openDownloads(folder: string): Downloads {
  const list = () => {
    let names: string[];
    try {
      names = readdirSync(folder);
    } catch {
      throw new SetupError(
        `StayHealthy cannot read ${folder}. Allow it for your terminal in System Settings > Privacy & Security > Files and Folders, or give the file yourself: npm run setup -- --client-file <path>`,
      );
    }
    return names
      .filter((name) => FILE_NAME.test(name))
      .flatMap((name) => {
        const path = join(folder, name);
        const stat = statSync(path, { throwIfNoEntry: false });
        return stat?.isFile()
          ? [{ path, time: stat.mtimeMs, version: `${path}:${stat.mtimeMs}` }]
          : [];
      })
      .sort((a, b) => b.time - a.time);
  };
  return {
    newest(ignore = new Set()) {
      for (const { path, version } of list()) {
        const file = ignore.has(version) ? null : parseClientFile(path);
        if (file) return file;
      }
      return null;
    },
    versions: () => new Set(list().map(({ version }) => version)),
  };
}
