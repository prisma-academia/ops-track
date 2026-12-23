# ADR-ARCH-02: one repository for the web app, the mobile app and their shared contracts

- **Status:** Proposed. Waiting on the owner (D-12 / Q-01): who owns the Expo app repository, and whether it may move.
- **Date:** 2026-12-23
- **Backlog:** ARCH-011 (`todov1/19-backlog.md`), `todov1/08-target-architecture.md` §8 and §14, risk R-03 (`todov1/20`)

## Context

The station app (Expo / React Native) lives in a separate repository. The
contract between it and the web app is implicit: the app was written against
whatever the routes accepted at the time. Risk R-03 (the app breaks silently
when an API changes) is rated high likelihood and high impact.

Since then the web side has:

- `/api/v1` with an OpenAPI 3.1 document built from the routes' zod schemas
  (ARCH-008) and a dependency-free TypeScript client at `/api/v1/sdk.ts`;
- devices and refresh tokens (ID-003), kiosk mode (ID-004) and the offline
  sync protocol (ARCH-009), all new contracts the app has to adopt;
- as of this ADR, **`packages/contracts`**: the zod schemas of the
  mobile-facing API (auth, sync commands and changes, dips, shifts, tenders).
  The web routes and services parse with these schemas, through the tsconfig
  path alias `@opstrack/contracts` (mirrored in both vitest configs). The
  package imports zod only; a lint boundary enforces that.

What is still missing is a way for the app to use the same schemas, so a
change that breaks the app fails a type check before it ships.

## Options

### (a) Monorepo: web, mobile and shared packages in one repository

```
/                     the Next.js app, where it is today (moves to apps/web later, or never)
apps/mobile/          the Expo app, imported with its history
packages/contracts/   zod schemas of the mobile-facing API (exists now)
packages/ui-tokens/   colours, spacing, type scale (later, if the app wants them)
```

npm workspaces (`"workspaces": ["apps/*", "packages/*"]` in the root
`package.json`). Turborepo only if CI time starts to hurt; it is not needed to
start.

- **For:** one pull request changes the route, the schema and the app
  together; the app's type check fails at once when a contract changes; one
  CI, one review; no publishing step.
- **Against:** Metro and Next resolve modules differently. Expo SDK 52+
  configures Metro for monorepos itself, but React and React Native versions
  must not be hoisted into the web app's tree (the web app is on React 19 with
  Next 16; React Native pins its own React). The Docker build context must
  leave `apps/mobile` out (`.dockerignore`). Mobile release tooling (EAS) has
  to be pointed at `apps/mobile`. Anyone with access to one app gets the other.

### (b) Separate repositories, contracts published as a package

`packages/contracts` (and the generated client) are published to a private
registry on every change; the app bumps the dependency.

- **For:** repositories and access stay as they are.
- **Against:** a registry to run and pay for, a version to bump and a lag
  between the API changing and the app noticing. Breakage is found when the
  app upgrades, not when the API changes.

### (c) Separate repositories, the app copies the contracts (today's interim)

The app fetches `/api/v1/sdk.ts` (and could copy `packages/contracts/src`)
and commits the files.

- **For:** nothing to set up.
- **Against:** the copy goes stale silently; it is the implicit contract
  again, with extra steps.

## Decision (recommended)

**(a) Monorepo with npm workspaces**, in steps that each leave both apps
working:

1. **Done (this change):** `packages/contracts`, consumed by the web app
   through a path alias, not a workspace, so the root `package.json` and the
   lockfile don't change.
2. Import the Expo repository into `apps/mobile` with its history
   (`git subtree add` or a filtered merge). Exclude it from the Docker
   context, from `tsc -p .` (the root `tsconfig.json` gets
   `"exclude": ["apps/mobile"]`; the app keeps its own tsconfig) and from the
   web lint.
3. Turn on npm workspaces. `packages/contracts` gets zod as a peer
   dependency (already declared). The app depends on `@opstrack/contracts`
   (`"*"`) and swaps its hand-written request types for `z.input<…>` of the
   contract schemas. The web keeps the path alias or switches to the
   workspace package; both resolve the same files.
4. CI: one job per app with path filters, and a contracts job that
   type-checks **both** apps whenever `packages/contracts/**` changes.
5. Later, if wanted: move the web app to `apps/web`, add
   `packages/ui-tokens`, and generate the `/api/v1` client into
   `packages/contracts` instead of serving it from `/api/v1/sdk.ts`.

If the owner keeps the repositories apart, fall back to **(b)** with the same
package: publish `packages/contracts` on change, versioned by
`CONTRACTS_VERSION`.

## Rules for the contracts package (either way)

- zod only. No imports from the web app, Prisma, Node built-ins or React Native.
- Additive once a released app depends on a shape: new optional fields and
  new sync commands are fine; removing or tightening a field needs a new
  `/api` version, because installed apps keep sending the old shape for months.
- Bump `CONTRACTS_VERSION` (semver) with each change.
- The name is `packages/contracts` (`todov1/08` sketched
  `packages/domain-contracts`; the shorter name was used, nothing else differs).

## Consequences

- Until step 2 the app still keeps its own copy; this ADR does not by itself
  remove R-03.
- Moving schemas into the package changed no request shape: the web modules
  (`lib/station/{dips,shifts,tenders}.ts`, `lib/sync/*`, `lib/auth/devices.ts`,
  `lib/storage/file-ref.ts`, the auth routes) re-export what they used to
  define, so callers did not change.
- The tender methods in the contract are checked at compile time against the
  database enum (`lib/station/tenders.ts`), so the two can't drift.
