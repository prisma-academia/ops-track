import { inject } from "vitest";

// Must run before tests/setup-env.ts so lib/env picks up the PGlite URL.
process.env.DATABASE_URL = inject("databaseUrl");
process.env.DATABASE_POOL_MAX = "1";
