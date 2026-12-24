import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import { moneyRulesConfig } from "./eslint/money-rules.mjs";
import { boundaryRulesConfig } from "./eslint/boundary-rules.mjs";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  moneyRulesConfig,
  ...boundaryRulesConfig,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
