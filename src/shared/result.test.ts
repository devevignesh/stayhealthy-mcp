import { describe, expect, it } from "vitest";
import { err, ok, type Result } from "./result.js";

function parsePositive(text: string): Result<number, "not_positive"> {
  const value = Number(text);
  return value > 0 ? ok(value) : err("not_positive");
}

describe("Result", () => {
  it("carries the value on success", () => {
    expect(parsePositive("3")).toEqual({ ok: true, value: 3 });
  });

  it("carries the typed error on failure", () => {
    expect(parsePositive("-1")).toEqual({ ok: false, error: "not_positive" });
  });
});
