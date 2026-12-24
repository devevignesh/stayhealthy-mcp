import { createInterface } from "node:readline/promises";

export interface CliIo {
  /** True only when a person is typing at a terminal. */
  interactive: boolean;
  out(text: string): void;
  err(text: string): void;
  ask(question: string): Promise<string>;
}

/** Ctrl+C or Ctrl+D counts as an empty answer. */
export function askOn(
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
): CliIo["ask"] {
  return async (question) => {
    const prompt = createInterface({ input, output });
    const closed = new Promise<string>((resolve) => {
      prompt.once("close", () => resolve(""));
    });
    try {
      return await Promise.race([
        prompt.question(question).catch(() => ""),
        closed,
      ]);
    } finally {
      prompt.close();
    }
  };
}
