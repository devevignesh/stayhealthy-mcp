import { expect, it } from "vitest";
import { printable, printableLine } from "./printable.js";

it("shows control characters and keeps normal layout", () => {
  expect(printable("a\r\n\tb 🚶 é\u001b[2J\rc\u009b\u202ed")).toBe(
    "a\n\tb 🚶 é\\u{1b}[2J\\u{d}c\\u{9b}\\u{202e}d",
  );
});

it("keeps single-line values on one line", () => {
  expect(printableLine("a\nApproved")).toBe("a\\u{a}Approved");
});
