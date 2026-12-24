import { parseArgs } from "node:util";
import {
  type AdviceBase,
  type AdviceItem,
  TOPICS,
} from "../advice-kb/index.js";
import type { CliIo } from "./io.js";
import { printable, printableLine } from "./printable.js";

const USAGE = `Usage: npm run cli -- advice <command>

  search [words] [--source <name>] [--topic <topic>]
  hide <advice-id>
  unhide <advice-id>

  --source can be repeated. Topics: ${TOPICS.join(", ")}`;

export async function runAdvice(
  args: readonly string[],
  io: CliIo,
  advice: AdviceBase,
): Promise<number> {
  const [command, ...rest] = args;
  if (command === "search") return search(rest, io, advice);
  const [id] = rest;
  if (id !== undefined && rest.length === 1) {
    if (command === "hide") return setHidden(id, true, io, advice);
    if (command === "unhide") return setHidden(id, false, io, advice);
  }
  return usage(io);
}

function setHidden(
  id: string,
  hidden: boolean,
  io: CliIo,
  advice: AdviceBase,
): number {
  if (!advice.setHidden(id, hidden)) {
    io.err(`No advice has the ID ${printableLine(id)}.`);
    return 1;
  }
  io.out(
    hidden
      ? `Hidden. Bring it back with: npm run cli -- advice unhide ${id}`
      : "The advice can be found again.",
  );
  return 0;
}

function usage(io: CliIo): number {
  io.err(USAGE);
  return 1;
}

function parseSearch(args: readonly string[]) {
  try {
    return parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        source: { type: "string", multiple: true },
        topic: { type: "string" },
      },
    });
  } catch {
    return null;
  }
}

function search(
  args: readonly string[],
  io: CliIo,
  advice: AdviceBase,
): number {
  const parsed = parseSearch(args);
  if (!parsed) return usage(io);
  const topic = TOPICS.find((name) => name === parsed.values.topic);
  if (parsed.values.topic !== undefined && !topic) return usage(io);
  const results = advice.search(
    {
      text: parsed.positionals.join(" "),
      sources: parsed.values.source,
      topic,
    },
    "cli",
  );
  if (results.unknownSources.length > 0) {
    for (const name of results.unknownSources) {
      io.err(`No enabled source is named "${printableLine(name)}".`);
    }
    return 1;
  }
  if (results.items.length === 0) {
    io.out("No matches.");
    return 0;
  }

  if (!results.matchedAllWords) {
    io.out("Nothing has every word. These have some of them.");
  }
  const total = results.matchesBySource.reduce(
    (n, { matches }) => n + matches,
    0,
  );
  const perSource = results.matchesBySource
    .map(({ source, matches }) => `${printableLine(source)} (${matches})`)
    .join(", ");
  io.out(`${total} match${total === 1 ? "" : "es"}: ${perSource}`);
  if (total > results.items.length) {
    io.out(`Showing the best ${results.items.length}.`);
  }
  for (const item of results.items) io.out(`\n${describe(item)}`);
  return 0;
}

function hints(item: AdviceItem): string[] {
  const found = [
    ["topics", item.topics],
    ["ages", item.ageMentions],
    ["clinical words", item.clinicalTerms],
  ] as const;
  const text = found
    .filter(([, words]) => words.length > 0)
    .map(
      ([label, words]) => `${label}: ${words.map(printableLine).join(", ")}`,
    );
  return text.length > 0 ? [`  Automatic hints: ${text.join("; ")}`] : [];
}

function describe(item: AdviceItem): string {
  const given = (value: string | null) => printableLine(value ?? "not given");
  return [
    `[${item.adviceId}] ${printableLine(item.title ?? "Untitled")}`,
    `  Source: ${printableLine(item.source)} (${item.sourceType})`,
    `  Author: ${given(item.author)}`,
    `  Link: ${given(item.url)}`,
    `  Date: ${given(item.publishedAt)}`,
    ...(item.attribution === "user_supplied"
      ? ["  From your file. StayHealthy cannot confirm who wrote it."]
      : []),
    ...hints(item),
    ...(item.truncated ? ["  Excerpt only:"] : []),
    // The border keeps imported text from passing for StayHealthy's own.
    ...printable(item.text)
      .split("\n")
      .map((line) => `  | ${line}`),
  ].join("\n");
}
