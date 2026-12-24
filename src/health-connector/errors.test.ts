import { describe, expect, it } from "vitest";
import { explainHealthError } from "./errors.js";

describe("explainHealthError", () => {
  it.each(["not_connected", "reauth_required", "scope_missing"] as const)(
    "sends %s to the sign-in command",
    (code) => {
      expect(explainHealthError(code).nextStep).toMatch(
        /npm --prefix "\/.*" run cli -- auth google$/,
      );
    },
  );
});
