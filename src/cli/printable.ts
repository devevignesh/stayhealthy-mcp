// Bidirectional controls can reorder text on screen, so they count too.
const CONTROLS = /[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

const visible = (character: string) =>
  `\\u{${character.codePointAt(0)?.toString(16)}}`;

/** Shows control characters, so text cannot fake or hide terminal output. */
export function printable(text: string): string {
  return text
    .replaceAll("\r\n", "\n")
    .replace(CONTROLS, (character) =>
      character === "\n" || character === "\t" ? character : visible(character),
    );
}

/** The same for a value that must stay on one line. */
export function printableLine(text: string): string {
  return text.replace(CONTROLS, visible);
}
