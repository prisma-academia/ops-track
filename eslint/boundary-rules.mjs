/**
 * ARCH-003: import boundaries, enforced by lint (CI fails on a forbidden import).
 *
 *   app/        → may use lib/ and components/
 *   components/ → UI only: never the database
 *   lib/        → below the UI: never app/ or components/ (type-only imports allowed)
 *   lib/db/     → the only place the un-extended Prisma clients may be imported
 *   pure rules  → lib/shared, posting rules, journal rules, state machines and
 *                 the settlement formula take no database and no Next.js
 *   packages/contracts → zod only (shared with the mobile app, ARCH-011)
 *
 * Tenant isolation (AGENTS.md) depends on every query going through the
 * extended client in lib/db/client.ts; the raw and base clients bypass it.
 * Scripts that need cross-tenant access live in prisma/ and are not linted
 * by these rules.
 *
 * Route files (ARCH-001, ARCH-003): every handler in app/api is written with
 * `defineRoute` and reads or writes through a repository (lib/db/repositories)
 * or a lib/ service, never `prisma` directly. Files that predate the rules
 * are frozen in eslint/legacy-routes.mjs; new files get the rules at once.
 *
 * ESLint applies the last matching config for a rule, so each area lists
 * every pattern that applies to it.
 */

import { LEGACY_ROUTE_HANDLERS, ROUTES_WITH_DIRECT_PRISMA } from "./legacy-routes.mjs";
import { LEGACY_FIND_BY_ID } from "./legacy-find-by-id.mjs";
import { repositoryPlugin } from "./repository-rules.mjs";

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

const CONTRACTS_ONLY_ZOD = {
  group: ["@/*", "node:*", "react", "react-native", "expo", "expo-*", "@prisma/*"],
  message: "packages/contracts is shared with the mobile app: import zod and sibling contract files only.",
};

/** A second PrismaClient would bypass the tenant extension; the enums and the Prisma namespace are fine. */
const NO_NEW_CLIENT = { name: "@/lib/generated/prisma/client", importNames: ["PrismaClient"], allowTypeImports: true, message: "Don't construct a PrismaClient; use @/lib/db/client." };

const rule = (...patterns) => ({ "@typescript-eslint/no-restricted-imports": ["error", { paths: [NO_NEW_CLIENT], patterns }] });

/** ARCH-003: route handlers call a repository or a service; the tenant-scoped client itself stays below them. */
const NO_PRISMA_IN_ROUTES = { name: "@/lib/db/client", importNames: ["prisma"], allowTypeImports: true, message: "ARCH-003: route handlers don't query directly. Use a repository (@/lib/db/repositories) or a lib/ service." };

/** ARCH-001: every exported HTTP handler is `defineRoute(...)` (re-exports from another route file are fine). */
const METHOD = "/^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/";
const DEFINE_ROUTE_MESSAGE = "ARCH-001: write route handlers as `export const POST = defineRoute({ ... })` (lib/api/define-route.ts).";
const useDefineRoute = {
  "no-restricted-syntax": [
    "error",
    { selector: `ExportNamedDeclaration > FunctionDeclaration[id.name=${METHOD}]`, message: DEFINE_ROUTE_MESSAGE },
    { selector: `ExportNamedDeclaration > VariableDeclaration > VariableDeclarator[id.name=${METHOD}]:not([init.type="CallExpression"][init.callee.name="defineRoute"])`, message: DEFINE_ROUTE_MESSAGE },
    { selector: `ExportNamedDeclaration[source=null] > ExportSpecifier[exported.name=${METHOD}]`, message: DEFINE_ROUTE_MESSAGE },
  ],
};

/** A literal path as a glob: route folders like [id] would otherwise read as character classes. */
const literal = (file) => file.replace(/[[\]]/g, (c) => `[${c}]`);
const ROUTE_FILES = ["app/api/**/route.ts"];

export const PURE_FILES = [
  "lib/shared/**/*.ts",
  "lib/ledger/posting-rules.ts",
  "lib/ledger/journal-rules.ts",
  "lib/state/machine-rules.ts",
  "lib/fleet/settlement-formula.ts",
  "lib/commercial/dunning-rules.ts",
  // ARCH-003: the domain layer (when it lands) takes no Prisma and no Next.js.
  "lib/domain/**/*.ts",
];

/** UX-001: no text below 12 px (Tailwind's text-xs is the floor). */
const TINY_TEXT = "/(^|[\\s:])text-\\[(([0-9]|1[01])(\\.[0-9]+)?px|0?\\.[0-6][0-9]*rem)\\]/";
const TINY_MESSAGE = "UX-001: no text below 12 px. Use text-xs or larger.";
const noTinyText = {
  "no-restricted-syntax": [
    "error",
    { selector: `Literal[value=${TINY_TEXT}]`, message: TINY_MESSAGE },
    { selector: `TemplateElement[value.raw=${TINY_TEXT}]`, message: TINY_MESSAGE },
  ],
};

export const boundaryRulesConfig = [
  { files: ["app/**/*.tsx", "components/**/*.tsx"], rules: noTinyText },
  { files: ["app/**/*.{ts,tsx}"], rules: rule(UNEXTENDED) },
  {
    files: ROUTE_FILES,
    ignores: ROUTES_WITH_DIRECT_PRISMA.map(literal),
    rules: { "@typescript-eslint/no-restricted-imports": ["error", { paths: [NO_NEW_CLIENT, NO_PRISMA_IN_ROUTES], patterns: [UNEXTENDED] }] },
  },
  { files: ROUTE_FILES, ignores: LEGACY_ROUTE_HANDLERS.map(literal), rules: useDefineRoute },
  { files: ["components/**/*.{ts,tsx}"], rules: rule(DB) },
  { files: ["lib/**/*.{ts,tsx}"], ignores: ["lib/db/**", "**/*.test.ts"], rules: rule(UI, UNEXTENDED) },
  { files: PURE_FILES, ignores: ["**/*.test.ts"], rules: rule(UI, DB, NEXT) },
  // ARCH-011: the shared mobile contracts take zod and nothing else, so the Expo app can use them as they are.
  { files: ["packages/contracts/**/*.ts"], rules: rule(CONTRACTS_ONLY_ZOD, NEXT) },
  // ARCH-003: tenant records are read by id through a repository (eslint/repository-rules.mjs).
  {
    files: ["app/**/*.{ts,tsx}", "components/**/*.{ts,tsx}", "lib/**/*.{ts,tsx}"],
    ignores: ["lib/db/repositories/**", "lib/generated/**", "**/*.test.ts", ...LEGACY_FIND_BY_ID.map(literal)],
    plugins: { "opstrack-repositories": repositoryPlugin },
    rules: { "opstrack-repositories/no-find-unique-by-id": "error" },
  },
];
