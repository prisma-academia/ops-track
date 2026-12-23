# 26 · Handoff: continuing the backlog in a cloud session

Work continues on branch `revamp/v1` (draft PR #22 into `main`). This file is
what a fresh session needs to carry on where the local session stopped.

## Where things stand

- Backlog: `19-backlog.md`. Progress and every decision: `24-build-log-and-pending-decisions.md`
  (one row per item; decisions D-01…D-59; open ones are for the owner).
- Last finished: FLT-001…006 and FLT-013 (fleet). Next: the remaining P1 items in
  `19-backlog.md` not yet logged in `24` (accounting DM-001…003, ID-001/003/004,
  ARCH-001/003/008/010, UX-001…008, COM/FIN, TEN-002, EXC-001, CMD-001, …).
- Production is **not** approved: never deploy or touch production. Staging deploys
  are run by the owner (the cloud session has no deploy credentials; don't ask for them).

## Rules (keep)

- Read `AGENTS.md` first: Next.js 16 has breaking changes (docs in
  `node_modules/next/dist/docs/`); role assignment is copy-at-assignment; tenant isolation
  is enforced by `lib/db/extension.ts` (fails closed); `lib/db/raw-client.ts` is for scripts only.
- The repo is **public**: no IPs, internal hostnames, hosting-panel details or other
  projects' names in code, commits or PR text. Tests use `example.com`, `203.0.113.x`,
  `*.opstrack.test`. Before each commit, grep the staged diff for IP addresses: must be 0.
- One commit per backlog item, explicit paths (`git add -- <paths>`), message ends with the
  co-author line used in the existing commits. Push to `revamp/v1` (updates PR #22).
- Log each item as a row in `24` (what changed, tests, "Not yet"), and any choice that is the
  owner's as a new decision D-60+ with a recommendation, marked `open`. Don't stop for them.
- New CLIs go in `prisma/`, not `scripts/`.

## Workflow per item

1. Schema change: copy `prisma/schema.prisma` aside, edit, `npx prisma format`, then
   `npx prisma migrate diff --from-schema <copy> --to-schema prisma/schema.prisma --script`
   into `prisma/migrations/<YYYYMMDDHHMMSS>_<name>/migration.sql` (next timestamp after the
   latest, currently `20261222003900`), then `npx prisma generate` and
   `node prisma/gen-tenant-refs.mjs`. New tenant models go in `STRICT_SCOPED`
   (`lib/db/scoped-models.ts`). `npm run -s db:check-drift` must say all migrations match.
2. Error codes go in `lib/api/error-catalogue.ts` (a unit test enforces it).
3. Worker-reachable code (`lib/jobs/catalog.ts` and what it imports) must not import `next/*`.
4. Don't call `audit()` inside a `prisma.$transaction` (it uses another connection and
   deadlocks on the single-connection test DB); audit after commit.
5. Checks, all must pass before committing:
   - `npx tsc --noEmit -p .` (vitest does not type-check)
   - `npx vitest run` (unit)
   - `npx vitest run -c vitest.integration.config.ts` (PGlite; route tests mock
     `@/lib/api/csrf-guard` and `@/lib/auth/guards`, see `tests/integration/order-status.test.ts`)
   - `npm run -s test:fleet`
   - Local builds need `SKIP_ENV_VALIDATION=1`.
   `smoke.test.ts` and `rate-limit.test.ts` occasionally time out under load; rerun once.
6. PGlite drops its connection after a unique violation: pre-check duplicates in tests.

## Patterns worth reusing

- State machines: `lib/state/machine.ts` (`defineMachine`, `recordTransition`); examples in
  `lib/fleet/trip.ts`, `lib/fleet/settlement.ts`, `lib/finance/periods.ts`.
- Approvals with maker ≠ checker and limits: `lib/auth/approvals.ts` (`assertApproval`).
- Integrity checks: `lib/integrity/checks.ts` (typed Prisma queries only).
- Stock is a ledger: write tank levels only through `lib/inventory/stock-movement-service.ts`.
