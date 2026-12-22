import path from "node:path";
import { defineConfig } from "vitest/config";

// Unit tests (QA-001). Integration tests that need Postgres live under
// tests/integration and run with `npm run test:integration` (QA-002).
export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(__dirname) },
  },
  test: {
    include: ["tests/unit/**/*.test.ts", "lib/**/*.vitest.ts"],
    environment: "node",
    setupFiles: ["tests/setup-env.ts"],
    restoreMocks: true,
  },
});
