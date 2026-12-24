import path from "node:path";
import { defineConfig } from "vitest/config";

// QA-002: integration tests against a real (PGlite) Postgres with all migrations.
export default defineConfig({
  resolve: {
    // ARCH-011: the shared contracts package (also a tsconfig path).
    alias: { "@opstrack/contracts": path.resolve(__dirname, "packages/contracts/src"), "@": path.resolve(__dirname) },
  },
  test: {
    include: ["tests/integration/**/*.test.ts"],
    environment: "node",
    globalSetup: ["tests/integration/global-setup.ts"],
    setupFiles: ["tests/integration/setup-db-env.ts", "tests/setup-env.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    restoreMocks: true,
  },
});
