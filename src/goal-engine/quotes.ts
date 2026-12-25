/** A quote must sit inside one document, so parts cannot be joined up. */
export const isQuoted = (
  documents: readonly string[],
  quote: string,
): boolean =>
  quote.trim() !== "" && documents.some((text) => text.includes(quote));

const NUMBER = String.raw`\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?`;
// Not part of a longer number, such as 18,000 or 1.8000.
const NUMBERS = new RegExp(
  String.raw`(?<![\d.,])(?:(${NUMBER})\s?(?:-|–|—|to)\s?)?(${NUMBER})(?![\d]|[.,]\d)(\s?k\b)?`,
  "gi",
);

/** Whether the quote has the number, as 8,000, 8000 or 8k. */
export function hasNumber(quote: string, number: number): boolean {
  for (const [, low, high, thousands] of quote.matchAll(NUMBERS)) {
    // In "7-8k", both numbers are thousands.
    const unit = thousands ? 1000 : 1;
    for (const written of [low, high]) {
      if (written === undefined) continue;
      const value = Number(written.replaceAll(",", ""));
      if (value === number || Math.round(value * unit) === number) return true;
    }
  }
  return false;
}
