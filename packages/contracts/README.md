# @opstrack/contracts

The zod schemas of the mobile-facing API (`/api/v1`): sign-in, refresh and
kiosk (`auth`), offline sync commands and changes (`sync`), tank dips
(`dips`), nozzle shifts (`shifts`) and tenders (`tenders`).

The web app consumes this package through a tsconfig path alias
(`@opstrack/contracts`, also mapped in the vitest configs); it is not
installed from a registry. The Expo app can copy or, after the monorepo move,
depend on it directly (see `docs/adr/ADR-ARCH-02-monorepo.md`).

Rules:

- **zod only.** No imports from the web app (`@/…`), Prisma, Node built-ins
  or React Native. The lint boundary rules enforce it.
- **Additive once shipped.** New optional fields and new sync commands are
  fine; removing or tightening a field needs a new API version, because
  installed apps keep sending the old shape.
- **Bump `CONTRACTS_VERSION`** (semver) in `src/index.ts` with every change.
