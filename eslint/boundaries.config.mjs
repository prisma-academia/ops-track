import { defineConfig, globalIgnores } from "eslint/config";
import nextTs from "eslint-config-next/typescript";
import { boundaryRulesConfig } from "./boundary-rules.mjs";

/**
 * ARCH-003: the import boundaries alone, so CI can block on them while the
 * full lint stays report-only (QA-009). eslint-config-next's TypeScript
 * entries supply the parser and plugin; their rules are dropped.
 *
 *   npm run lint:boundaries
 */
export default defineConfig([
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  ...nextTs.map(({ rules, ...parserAndPlugins }) => parserAndPlugins),
  ...boundaryRulesConfig,
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "lib/generated/**"]),
]);
