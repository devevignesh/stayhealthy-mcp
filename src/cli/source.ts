import { resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  type AdviceBase,
  type AdviceError,
  SOURCE_ACCESS,
  type SourceSummary,
} from "../advice-kb/index.js";
import type { GoalEngine } from "../goal-engine/index.js";
import type { CliIo } from "./io.js";
import { printableLine } from "./printable.js";

const USAGE = `Usage: npm run cli -- source <command>

  add file <path> [--name <name>] [--author <name>] [--url <link>]
  list
  sync [name]
  disable <name>
  enable <name>
  ai-access <name> on|off
  remove <name>`;

export async function runSource(
  args: readonly string[],
  io: CliIo,
  {
    advice,
    goals,
    folder,
  }: {
    advice: AdviceBase;
    goals: Pick<GoalEngine, "goalsQuoting">;
    /** Relative paths start here. */
    folder: string;
  },
): Promise<number> {
  const [command, ...rest] = args;
  if (command === "add") return add(rest, io, advice, folder);
  if (command === "list" && rest.length === 0) return list(io, advice);
  const [name, state] = rest;
  if (name !== undefined && rest.length === 1) {
    if (command === "disable") return setEnabled(name, false, io, advice);
    if (command === "enable") return setEnabled(name, true, io, advice);
    if (command === "remove") return remove(name, io, advice, goals);
  }
  if (command === "ai-access" && name !== undefined && rest.length === 2) {
    if (state === "on") return allowAi(name, io, advice);
    if (state === "off") return stopAi(name, io, advice);
  }
  if (command === "sync" && rest.length <= 1) return sync(name, io, advice);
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

async function add(
  args: readonly string[],
  io: CliIo,
  advice: AdviceBase,
  folder: string,
): Promise<number> {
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
  io.out(`Added "${printableLine(name)}" with ${items(counts.added)}.\n`);
  if (io.interactive && (await agrees(io))) {
    const allowed = advice.setAiAccess(name, true);
    if (!allowed.ok) return fail(io, allowed.error);
    io.out(AI_ON);
  } else {
    io.out(
      "AI clients cannot read it. To allow that: npm run cli -- source ai-access <name> on",
    );
  }
  return 0;
}

const AI_ON = "AI clients can now read this source.";

async function agrees(io: CliIo): Promise<boolean> {
  io.out(SOURCE_ACCESS.text);
  const answer = await io.ask("\nType yes to allow this: ");
  return answer.trim() === "yes";
}

async function allowAi(
  name: string,
  io: CliIo,
  advice: AdviceBase,
): Promise<number> {
  if (!io.interactive) {
    io.err("Turning on AI access needs an interactive terminal.");
    return 1;
  }
  const source = advice.findSource(name);
  if (!source.ok) return fail(io, source.error);
  if (!(await agrees(io))) {
    io.err("Nothing changed.");
    return 1;
  }
  const allowed = advice.setAiAccess(name, true);
  if (!allowed.ok) return fail(io, allowed.error);
  io.out(AI_ON);
  return 0;
}

function stopAi(name: string, io: CliIo, advice: AdviceBase): number {
  const stopped = advice.setAiAccess(name, false);
  if (!stopped.ok) return fail(io, stopped.error);
  io.out("AI clients can no longer read this source.");
  return 0;
}

const items = (count: number) => `${count} item${count === 1 ? "" : "s"}`;

function list(io: CliIo, advice: AdviceBase): number {
  const sources = advice.listSources("cli");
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
    `  Topics: ${source.topics.join(", ") || "none found"}`,
    ...(source.hidden.length > 0
      ? [`  Hidden items: ${source.hidden.join(", ")}`]
      : []),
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

function setEnabled(
  name: string,
  enabled: boolean,
  io: CliIo,
  advice: AdviceBase,
): number {
  const changed = advice.setEnabled(name, enabled);
  if (!changed.ok) return fail(io, changed.error);
  io.out(
    enabled
      ? "Enabled. Its advice can be searched again."
      : "Disabled. Its advice is left out of every search. Nothing was deleted.",
  );
  return 0;
}

async function remove(
  name: string,
  io: CliIo,
  advice: AdviceBase,
  goals: Pick<GoalEngine, "goalsQuoting">,
): Promise<number> {
  if (!io.interactive) {
    io.err("Removing a source needs an interactive terminal.");
    return 1;
  }
  const source = advice.findSource(name);
  if (!source.ok) return fail(io, source.error);
  io.out(
    `This permanently deletes "${printableLine(source.value.name)}" and its ${items(source.value.items)} from StayHealthy. Your own file is not touched.`,
  );
  const quoting = goals.goalsQuoting(source.value.name);
  if (quoting.length > 0) {
    const list = quoting.map(({ goalId, status }) => `${goalId} (${status})`);
    io.out(
      `These goals quote it: ${list.join(", ")}. Their quotes are deleted too. An active goal continues, but a proposal can no longer be approved.`,
    );
  }
  if ((await io.ask("\nType remove to continue: ")).trim() !== "remove") {
    io.err("Nothing changed.");
    return 1;
  }
  const removed = advice.remove(name);
  if (!removed.ok) return fail(io, removed.error);
  io.out("Removed.");
  if (removed.value.erased) return 0;
  io.err(NOT_ERASED);
  return 1;
}

const NOT_ERASED =
  "The old text is no longer used, but another program keeps a trace of it in the database's log. Quit Claude and any database viewer to clear it.";

function fail(io: CliIo, error: AdviceError): number {
  io.err(printableLine(error.message));
  return 1;
}
