import { z } from "zod";
import { ok, type Result } from "../shared/result.js";
import { type AdviceError, adviceError, type ImportItem } from "./store.js";

const text = (max: number) =>
  z
    .string()
    .max(max)
    .refine((value) => value.trim() !== "", "must not be blank")
    // SQLite would silently replace half a character.
    .refine((value) => value.isWellFormed(), "contains broken Unicode");

const itemSchema = z.strictObject({
  id: text(200),
  author: text(500).optional(),
  title: text(500).optional(),
  url: z
    .url({ protocol: /^https?$/ })
    .max(2000)
    .optional(),
  published_at: z
    .union([z.iso.date(), z.iso.datetime({ offset: true })], {
      error: "must be a date such as 2026-05-01",
    })
    .optional(),
  // The size of the whole item is checked when it is saved.
  documents: z.array(text(Number.MAX_SAFE_INTEGER)).min(1),
});

const fileSchema = z.strictObject({
  format: z.literal("stayhealthy-advice"),
  version: z.literal(1),
  items: z.array(z.unknown()).min(1),
});

/** Checks every entry, so a file with one mistake is refused as a whole. */
export function parseAdviceJson(
  content: string,
): Result<ImportItem[], AdviceError> {
  let json: unknown;
  try {
    json = JSON.parse(content.replace(/^\uFEFF/, ""));
  } catch {
    return adviceError("invalid_format", "The file is not valid JSON.");
  }
  const file = fileSchema.safeParse(json);
  if (!file.success) {
    return adviceError(
      "invalid_format",
      `The file is not in the stayhealthy-advice format, version 1. ${explain(file.error)}`,
    );
  }

  const items: ImportItem[] = [];
  const positions = new Map<string, number>();
  for (const [index, entry] of file.data.items.entries()) {
    const parsed = itemSchema.safeParse(entry);
    if (!parsed.success) {
      return adviceError(
        "invalid_format",
        `${label(index, entry)}: ${explain(parsed.error)}`,
      );
    }
    const { id, title, author, url, published_at, documents } = parsed.data;
    const first = positions.get(id);
    if (first !== undefined) {
      return adviceError(
        "invalid_format",
        `${label(index, entry)}: has the same id as item ${first + 1}.`,
      );
    }
    positions.set(id, index);
    items.push({
      externalId: id,
      title: title ?? null,
      author: author ?? null,
      url: url ?? null,
      publishedAt: published_at ?? null,
      attribution: "user_supplied",
      documents: documents.map((part) => ({ externalId: null, text: part })),
    });
  }
  return ok(items);
}

function label(index: number, entry: unknown): string {
  const id = z.object({ id: z.string() }).safeParse(entry);
  return `Item ${index + 1}${id.success ? ` ("${id.data.id.slice(0, 200)}")` : ""}`;
}

function explain(error: z.ZodError): string {
  const [issue] = error.issues;
  if (!issue) return "Unknown problem.";
  const field = issue.path
    .map((key) => (typeof key === "number" ? `[${key}]` : `.${String(key)}`))
    .join("")
    .replace(/^\./, "");
  return field ? `${field}: ${issue.message}` : issue.message;
}
