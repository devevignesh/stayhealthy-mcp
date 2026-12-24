import { resolve } from "node:path";
import { parseArgs } from "node:util";
import type {
  AdviceBase,
  AdviceError,
  SourceSummary,
} from "../advice-kb/index.js";
import type { CliIo } from "./io.js";
import { printableLine } from "./printable.js";

const USAGE = `Usage: npm run cli -- source <command>

  add file <path> [--name <name>] [--author <name>] [--url <link>]
  list
  sync [name]`;

/** Relative paths start at the given folder. */
export async function runSource(
  args: readonly string[],
  io: CliIo,
  advice: AdviceBase,
  folder: string,
): Promise<number> {
  const [command, ...rest] = args;
  if (command === "add") return add(rest, io, advice, folder);
  if (command === "list" && rest.length === 0) return list(io, advice);
  if (command === "sync" && rest.length <= 1) return sync(rest[0], io, advice);
  return usage(io);
}

function usage(io: CliIo): number {
  io.err(USAGE);
  return 1;
}

function parseAdd(args: readonly string[]) {
  try {
    return parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        name: { type: "string" },
        author: { type: "string" },
        url: { type: "string" },
      },
    });
  } catch {
    return null;
  }
}

function add(
  args: readonly string[],
  io: CliIo,
  advice: AdviceBase,
  folder: string,
): number {
  const parsed = parseAdd(args);
  const [type, path, ...rest] = parsed?.positionals ?? [];
  if (!parsed || type !== "file" || !path || rest.length > 0) return usage(io);
  const { url } = parsed.values;
  if (url !== undefined && !/^https?:$/.test(URL.parse(url)?.protocol ?? "")) {
    io.err("--url must be a link that starts with https:// or http://.");
    return 1;
  }

  const added = advice.addFile({
    ...parsed.values,
    path: resolve(folder, path),
  });
  if (!added.ok) return fail(io, added.error);
  const { name, counts } = added.value;
  io.out(`Added "${name}" with ${items(counts.added)}.`);
  return 0;
}

const items = (count: number) => `${count} item${count === 1 ? "" : "s"}`;

function list(io: CliIo, advice: AdviceBase): number {
  const sources = advice.listSources();
  io.out(
    sources.length === 0
      ? "No sources yet. Add one with: npm run cli -- source add file <path>"
      : sources.map(describe).join("\n\n"),
  );
  return 0;
}

function describe(source: SourceSummary): string {
  return [
    `${printableLine(source.name)}${source.enabled ? "" : " (disabled)"}`,
    `  Type: ${source.type} (${printableLine(source.location)})`,
    `  Author: ${printableLine(source.author ?? "not given")}`,
    `  Items: ${source.items}`,
    `  Last sync: ${new Date(source.syncedAt).toLocaleString()}`,
    `  AI access: ${source.aiAccess ? "on" : "off"}`,
  ].join("\n");
}

function sync(name: string | undefined, io: CliIo, advice: AdviceBase): number {
  const synced = advice.sync(name);
  if (!synced.ok) return fail(io, synced.error);
  const { sources, erased } = synced.value;
  if (sources.length === 0) io.out("No enabled sources to sync.");
  for (const source of sources) {
    const title = printableLine(source.name);
    if (source.result.ok) {
      const { added, updated, removed, unchanged } = source.result.value;
      io.out(
        `${title}: ${added} added, ${updated} updated, ${removed} removed, ${unchanged} unchanged`,
      );
    } else {
      io.err(
        `${title}: ${printableLine(source.result.error.message)} The stored copy is unchanged.`,
      );
    }
  }
  if (!erased) io.err(NOT_ERASED);
  return erased && sources.every(({ result }) => result.ok) ? 0 : 1;
}

const NOT_ERASED =
  "The old text is no longer used, but another program keeps a trace of it in the database's log. Quit Claude and any database viewer to clear it.";

function fail(io: CliIo, error: AdviceError): number {
  io.err(printableLine(error.message));
  return 1;
}
