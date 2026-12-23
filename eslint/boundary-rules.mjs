/**
 * ARCH-003: import boundaries, enforced by lint (CI fails on a forbidden import).
 *
 *   app/        → may use lib/ and components/
 *   components/ → UI only: never the database
 *   lib/        → below the UI: never app/ or components/ (type-only imports allowed)
 *   lib/db/     → the only place the un-extended Prisma clients may be imported
 *   pure rules  → lib/shared, posting rules, journal rules, state machines and
 *                 the settlement formula take no database and no Next.js
 *
 * Tenant isolation (AGENTS.md) depends on every query going through the
 * extended client in lib/db/client.ts; the raw and base clients bypass it.
 * Scripts that need cross-tenant access live in prisma/ and are not linted
 * by these rules.
 *
 * ESLint applies the last matching config for a rule, so each area lists
 * every pattern that applies to it.
 */

const UNEXTENDED = {
  group: ["@/lib/db/raw-client", "@/lib/db/base-client", "**/lib/db/raw-client", "**/lib/db/base-client"],
  allowTypeImports: true,
  message: "Use the tenant-scoped client from @/lib/db/client. The raw and base clients bypass tenant isolation; scripts belong in prisma/.",
};
const UI = {
  group: ["@/app/*", "@/components/*"],
  allowTypeImports: true,
  message: "lib/ sits below the UI. Move what both need into lib/.",
};
const DB = {
  group: ["@/lib/db/*", "@/lib/generated/prisma/client"],
  allowTypeImports: true,
  message: "This module has no database access. Query in a lib/ service and pass the data in.",
};
const NEXT = {
  group: ["next/*", "next"],
  allowTypeImports: true,
  message: "Pure rules don't depend on Next.js.",
};

/** A second PrismaClient would bypass the tenant extension; the enums and the Prisma namespace are fine. */
const NO_NEW_CLIENT = { name: "@/lib/generated/prisma/client", importNames: ["PrismaClient"], allowTypeImports: true, message: "Don't construct a PrismaClient; use @/lib/db/client." };

const rule = (...patterns) => ({ "@typescript-eslint/no-restricted-imports": ["error", { paths: [NO_NEW_CLIENT], patterns }] });

export const PURE_FILES = [
  "lib/shared/**/*.ts",
  "lib/ledger/posting-rules.ts",
  "lib/ledger/journal-rules.ts",
  "lib/state/machine-rules.ts",
  "lib/fleet/settlement-formula.ts",
  "lib/commercial/dunning-rules.ts",
];

export const boundaryRulesConfig = [
  { files: ["app/**/*.{ts,tsx}"], rules: rule(UNEXTENDED) },
  { files: ["components/**/*.{ts,tsx}"], rules: rule(DB) },
  { files: ["lib/**/*.{ts,tsx}"], ignores: ["lib/db/**", "**/*.test.ts"], rules: rule(UI, UNEXTENDED) },
  { files: PURE_FILES, ignores: ["**/*.test.ts"], rules: rule(UI, DB, NEXT) },
];
