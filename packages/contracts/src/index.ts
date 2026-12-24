/**
 * @opstrack/contracts (ARCH-011): the zod schemas of the mobile-facing API.
 *
 * The web routes parse with these schemas, so a change here is a change to
 * what the apps may send. Rules:
 *   - zod only: no imports from the web app, Prisma, Node or React Native;
 *   - additive changes only once an app version ships with them (new optional
 *     fields, new commands); anything else needs a new /api version;
 *   - bump CONTRACTS_VERSION (semver) with every change.
 *
 * See docs/adr/ADR-ARCH-02-monorepo.md.
 */
export const CONTRACTS_VERSION = "1.1.0";

export * from "./common";
export * from "./auth";
export * from "./dips";
export * from "./shifts";
export * from "./tenders";
export * from "./generators";
export * from "./transfers";
export * from "./sync";
