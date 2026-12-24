import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readFileSync,
} from "node:fs";
import { basename, extname } from "node:path";
import { ok, type Result } from "../shared/result.js";
import { parseAdviceJson } from "./json-format.js";
import { type AdviceError, adviceError, type ImportBatch } from "./store.js";

const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** Reads a whole advice file. Never changes it or follows links inside it. */
export function readAdviceFile(path: string): Result<ImportBatch, AdviceError> {
  const type = extname(path).toLowerCase();
  if (type !== ".md" && type !== ".txt" && type !== ".json") {
    return adviceError(
      "unsupported_file",
      `${path} is not a .md, .txt or .json file.`,
    );
  }
  const text = readText(path);
  if (!text.ok) return text;
  if (text.value.trim() === "") {
    return adviceError("invalid_format", `${path} has no text.`);
  }
  if (type === ".json") {
    const items = parseAdviceJson(text.value);
    return items.ok ? ok({ complete: true, items: items.value }) : items;
  }
  return ok({
    complete: true,
    items: [
      {
        // One file is one item, so it needs no better ID.
        externalId: "file",
        title: null,
        author: null,
        url: null,
        publishedAt: null,
        attribution: "user_supplied",
        documents: [{ externalId: null, text: text.value }],
      },
    ],
  });
}

function readText(path: string): Result<string, AdviceError> {
  let file: number | undefined;
  try {
    // Non-blocking, because opening a named pipe would otherwise wait forever.
    file = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
    const stats = fstatSync(file);
    if (!stats.isFile()) {
      return adviceError("unsupported_file", `${path} is not a regular file.`);
    }
    if (stats.size > MAX_FILE_BYTES) {
      return adviceError("unsupported_file", `${path} is larger than 10 MB.`);
    }
    const bytes = readFileSync(file);
    try {
      return ok(
        new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
          bytes,
        ),
      );
    } catch {
      return adviceError("unsupported_file", `${path} is not UTF-8 text.`);
    }
  } catch {
    return adviceError(
      "file_unreadable",
      `${path} could not be read. Check that it exists and that you can open it.`,
    );
  } finally {
    if (file !== undefined) closeSync(file);
  }
}

export function nameFromFile(path: string): string {
  return basename(path, extname(path));
}
