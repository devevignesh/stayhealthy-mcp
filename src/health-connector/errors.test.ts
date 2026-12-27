import { describe, expect, it } from "vitest";
import { explainHealthError } from "./errors.js";

describe("explainHealthError", () => {
  it("sends a first-time user to the guided setup", () => {
    expect(explainHealthError("not_connected").nextStep).toMatch(
      /run cli -- setup$/,
    );
  });

  it.each(["reauth_required", "scope_missing"] as const)(
    "sends %s to the sign-in command",
    (code) => {
      expect(explainHealthError(code).nextStep).toMatch(
        /npm --prefix "\/.*" run cli -- auth google$/,
      );
    },
  );
});
