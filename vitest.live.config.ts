import { defineConfig } from "vitest/config";

// Reads the real Google account, so it only runs with `npm run test:live`.
export default defineConfig({
  test: { include: ["tests/live/**/*.test.ts"], testTimeout: 60_000 },
});
