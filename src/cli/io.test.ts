import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { askOn } from "./io.js";

describe("askOn", () => {
  it("returns the typed line", async () => {
    const input = new PassThrough();
    const answer = askOn(input, new PassThrough())("Continue? ");
    input.write("yes\n");

    expect(await answer).toBe("yes");
  });

  it("returns an empty answer when the user presses Ctrl+D", async () => {
    const input = new PassThrough();
    const answer = askOn(input, new PassThrough())("Continue? ");
    input.end();

    expect(await answer).toBe("");
  });
});
