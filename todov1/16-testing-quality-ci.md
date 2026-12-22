# 16 — Testing, Quality Gates & CI/CD

> **Status:** Draft v1 · **Owner:** Eng · **Depends on:** `08` (architecture), `15` (deployment) · **Feeds:** `18`, `19`
>
> Today: **4 test files** (`lib/fleet/*.test.ts`, fleet maths only, run by `tsx --test`), **no CI** (`.github/` doesn't exist), **no e2e**, **no DB integration tests**, ESLint = `eslint-config-next` defaults, no type-check step outside `next build`, no formatting standard, no pre-commit hooks. For a product that moves money and stock, this is the single largest production-readiness gap after migrations.

---

## 1. Quality principles

1. **Money and litres are tested like a bank tests ledgers.** Every calculation (variance, landed cost, transport deductions, P&L attribution, wallet balances) has table-driven unit tests and **property-based tests** for invariants (conservation of volume, debits = credits).
2. **Tenant isolation has its own test suite** that tries to break it on every PR.
3. **Workflows are tested end-to-end on a phone viewport** (Station App is phone-first).
4. **Accessibility is tested automatically** (axe) and manually (keyboard + screen reader) before each release.
5. **Tests run against real Postgres** (Testcontainers / CI service), never mocks of Prisma for integration.
6. **Fast feedback:** unit < 60 s, PR pipeline < 12 min.

---

## 2. Test pyramid (target)

| Layer | Tooling | Scope | Target |
|---|---|---|---|
| Static | `tsc --noEmit`, ESLint (+ `typescript-eslint` strict-type-checked on `lib/**`), Prettier, `knip` (dead code/deps) | Whole repo | 0 errors on PR |
| Unit | **Vitest** (migrate from `node:test`; same assertions, better DX, coverage, watch) + **fast-check** for property tests | `lib/**` domain services, calculators, validators, policies | ≥ 85% line coverage on `lib/domain/**` (new domain layer from `08`) |
| Integration (DB) | Vitest + **Testcontainers Postgres 17** (or CI service container) + `prisma migrate deploy` + factories | Domain services with real transactions, RLS, tenant extension, ledger posting, idempotency | All write paths of money/stock |
| API contract | Vitest calling route handlers via `next-test-api-route-handler` or a thin HTTP harness; Zod schemas → OpenAPI snapshot | Every `/api/**` route: authz (401/403), validation (400), tenant isolation (404 across tenants), happy path | 100% of routes have an authz test |
| E2E | **Playwright** (Chromium + WebKit + mobile Pixel 7 emulation), seeded tenants, multi-host via `*.localtest.me` | Critical journeys (§4) | 25 journeys, run on PR (smoke subset) + nightly (full) |
| Accessibility | `@axe-core/playwright` in e2e; Storybook a11y addon for components | Every page in e2e; every UI component story | 0 serious/critical violations |
| Visual | Playwright screenshots (or Chromatic if Storybook adopted) | Design-system components, print layouts (waybill, invoice, DSR) | Reviewed diffs |
| Performance | Lighthouse CI (budgets), `k6` load tests against staging | Station App pages; hot APIs (sales, dips, dashboard) | p95 API < 300 ms at 50 RPS/tenant; LCP < 2.5 s on Moto G-class |
| Security | Semgrep (OWASP + Next.js rules), `npm audit`/OSV-Scanner, Gitleaks, Trivy image scan, ZAP baseline vs staging | Repo, deps, image, running app | No high/critical unresolved |
| AI evals | Eval harness (see `12` §6) | Copilot grounding, OCR accuracy, safety probes | Block merge on regression |
| Migration safety | `prisma migrate diff` check + **squawk** (Postgres migration linter) | Every migration | No unsafe locks on hot tables |

---

## 3. Critical invariants (property-based tests)

| ID | Invariant | Where |
|---|---|---|
| INV-1 | For a closed dipping session: `opening + received − Σ(closing deltas) = final closing` | dipping service |
| INV-2 | Ledger: for every journal, `Σ debit = Σ credit`; account balance = Σ entries | ledger service (new, `09`) |
| INV-3 | Waybill: `Σ allocation.litersToDispense ≤ litresLoaded`; `received ≤ dispatched + tolerance` unless a variance exception exists | waybill service |
| INV-4 | Transport: `litresCarried = Σ delivered + Σ returned + Σ lost` when COMPLETED | fleet service |
| INV-5 | Transporter net fee = gross fee − Σ attributed deductions; never negative fee payment (excess becomes a recoverable receivable) | `transport-deductions` |
| INV-6 | Client wallet: balance = Σ ledger entries; never negative for PREPAID; ≤ credit limit for POSTPAID | client wallet |
| INV-7 | Idempotency: replaying the same `Idempotency-Key` returns the same result and creates no duplicate rows | all POST money/stock routes |
| INV-8 | Tenant isolation: any record created under tenant A is invisible (404) to tenant B through every route and AI tool | isolation suite |
| INV-9 | Price: a sale's applied price = the price effective at the closing timestamp for that station+product | pricing service |
| INV-10 | Period lock: no mutation is accepted for a locked period except via an audited reversal entry | posting guard |

---

## 4. E2E journeys (Playwright)

**Smoke on every PR (≈8 min):** J1, J3, J5, J9, J14, J20.

| # | Journey | Persona | Viewport |
|---|---|---|---|
| J1 | Tenant owner logs in on `{tenant}.localtest.me/admin`, lands on Command Center | EX-1 | desktop |
| J2 | Platform admin creates tenant → owner receives invite → sets password | PA-1 / EX-1 | desktop |
| J3 | Station manager opens day, records opening dips for 3 tanks | ST-1 | **mobile** |
| J4 | Mid-day price change via Price Control; session auto-closes with PRICE_CHANGE | ST-1 | mobile |
| J5 | Day Close: closing dips → generated sales → POS + transfer payments with receipt upload → submit | ST-1 | mobile |
| J6 | Manager approves day; finance rejects one payment; station corrects; re-approve | EX-2 | desktop |
| J7 | Product receipt: waybill arrives, verification checklist, before/after dip, variance → ticket auto-raised | ST-1 | mobile |
| J8 | Expense recorded with receipt → approved by manager (SoD: recorder ≠ approver) | ST-2 / ST-1 | mobile/desktop |
| J9 | Fleet: create order → invite transporter → accept → create transport → deliver to 2 stations → complete | FL-1 | desktop |
| J10 | In-transit loss logged; deduction applied to transporter fee per supplier type | FL-1 | desktop |
| J11 | Incoming payment from customer; ledger and ageing update | EX-2 | desktop |
| J12 | Outgoing supplier payment; order payment status updates | EX-2 | desktop |
| J13 | Client self-registers via OTP on `{tenant}.localtest.me` | CL-1 | mobile |
| J14 | Client funds wallet (Paystack test mode, webhook simulated) | CL-1 | mobile |
| J15 | Station dispenses to client vehicle via lookup; wallet debited; receipt sent | ST-1 / CL-2 | mobile |
| J16 | User with limited permissions cannot see Fleet nav or call Fleet APIs | any | desktop |
| J17 | Suspended tenant → maintenance screen; trial expiry banner | EX-1 | desktop |
| J18 | Password reset via email OTP; lockout after N failures | any | desktop |
| J19 | Offline: record dips with network disabled → reconnect → sync without duplicates | ST-1 | mobile |
| J20 | Notifications: price change broadcast reaches in-app inbox | ST-1 | desktop |
| J21 | Print: delivery invoice and waybill render correctly (PDF snapshot) | FL-1 | desktop |
| J22 | AI: snap a POS slip → fields prefilled → confirm | ST-2 | mobile |
| J23 | AI: Ask OpsTrack "sales yesterday by station" → numbers equal SQL fixture | EX-1 | desktop |
| J24 | Period close: lock November; attempt edit → blocked; reversal allowed | EX-2 | desktop |
| J25 | Language switch to Hausa; key Station App screens fully translated | ST-3 | mobile |

**Test data:** a deterministic seed (`prisma/seed/` split into `platform`, `demo-tenant-station`, `demo-tenant-fleet`, `demo-tenant-both`) with factories (`@faker-js/faker` seeded) and **frozen clock** (`Africa/Lagos`).

**Multi-host locally/CI:** use `*.localtest.me` (resolves to 127.0.0.1) so `proxy.ts` host resolution works without editing hosts files.

---

## 5. Tenant-isolation test suite (must exist before any other refactor)

1. Seed tenants A and B with one of **every** tenant-scoped model.
2. Generate the list of all `app/api/**/route.ts` handlers automatically (glob), and for each `[id]`-style route, call it as an A-user with B's IDs → expect 404 (not 403, to avoid existence leaks).
3. Assert every Prisma model with a `tenantId` column is listed in `lib/db/scoped-models.ts` (a schema-vs-list diff test). This catches "new model forgot to be scoped".
4. Assert no import of `lib/db/raw-client.ts` from `app/**` (ESLint `no-restricted-imports` + test).
5. Once RLS lands (`10`), run the same suite with the app-layer extension **disabled** to prove the DB wall holds alone.

---

## 6. CI pipeline (GitHub Actions)

```mermaid
flowchart LR
  A[push / PR] --> B[install + cache\nnpm ci]
  B --> C1[lint + typecheck\n+ prettier + knip]
  B --> C2[unit tests\nvitest]
  B --> C3[security static\nsemgrep · gitleaks · osv]
  C1 & C2 --> D[integration tests\nPostgres 17 + Redis service]
  D --> E[build image\nDocker buildx, cache to GHCR]
  E --> F[e2e smoke\nPlaywright vs container\n+ axe]
  E --> G[trivy image scan]
  F & G --> H{main branch?}
  H -- no --> I[PR checks done\npreview optional]
  H -- yes --> J[push image :sha + :main to GHCR]
  J --> K[deploy staging via Dokploy API\nmigrate deploy as release step]
  K --> L[post-deploy smoke + ZAP baseline]
  L --> M[manual approval]
  M --> N[promote same image digest to prod]
  N --> O[smoke + error-budget watch 30 min\nauto-rollback hook]
```

### Workflows
| File | Trigger | Jobs |
|---|---|---|
| `.github/workflows/ci.yml` | PR, push | lint, typecheck, unit, integration, build, e2e-smoke, scans |
| `.github/workflows/release.yml` | push to `main`, tags `v*` | build & push image (GHCR), deploy staging, promote to prod on approval |
| `.github/workflows/nightly.yml` | cron 01:00 WAT | full e2e (all browsers + mobile), k6 load test vs staging, AI eval full set, dependency audit |
| `.github/workflows/migration-check.yml` | PR touching `prisma/**` | `prisma migrate diff`, squawk lint, "migration present if schema changed" check |

### Branch and release policy
- Trunk-based: short-lived branches → PR → squash merge to `main`. Conventional Commits (already used) → automated changelog (`release-please`).
- Required checks: lint, typecheck, unit, integration, e2e-smoke, migration-check, CodeQL/Semgrep.
- CODEOWNERS for `prisma/**`, `lib/auth/**`, `lib/db/**`, `lib/ledger/**` (2 approvals).
- **Build once, promote the same image digest** (staging → prod). Never build on the production server.

---

## 7. Local developer quality loop
- `npm run check` = typecheck + lint + unit (pre-push hook via **lefthook**).
- `npm run test:int` spins Testcontainers.
- `npm run e2e:ui` Playwright UI mode with seeded tenant.
- `docker compose -f docker-compose.dev.yml up` → Postgres 17, Redis 7, MinIO, Mailpit (SMTP catcher), so local mirrors Dokploy shared services.
- Claude Code: add `.claude/settings.json` hooks to run `npm run check` on Stop, and use the `/code-review` and `/security-review` skills on every branch (see `17`).

---

## 8. Definition of Done (applies to every backlog item)

- [ ] Acceptance criteria from `05-user-stories.md` covered by tests at the right layer
- [ ] Authz + tenant-isolation test for any new route/tool
- [ ] Migration created with `prisma migrate dev` (never `db push`), linted, reversible plan noted
- [ ] Audit event emitted for every state change
- [ ] Loading, empty, error states implemented; mobile viewport checked
- [ ] axe clean; keyboard path verified; strings in `messages/*.json`
- [ ] Observability: structured log with `requestId`/`tenantId`; metric or trace span for new hot path
- [ ] Docs: user help snippet (feeds AU-4 Help assistant) + ADR if architectural
- [ ] Feature flag for risky changes; rollback plan stated in PR

---

## 9. Backlog seeds

`QA-001` Vitest migration + coverage · `QA-002` Testcontainers integration harness · `QA-003` tenant isolation suite · `QA-004` scoped-models schema diff test · `QA-005` Playwright setup with `*.localtest.me` + seeded tenants · `QA-006` smoke journeys J1/J3/J5/J9/J14/J20 · `QA-007` axe in e2e · `QA-008` property tests INV-1…INV-10 · `QA-009` CI workflow · `QA-010` release workflow + Dokploy deploy · `QA-011` nightly workflow · `QA-012` migration-check workflow + squawk · `QA-013` Semgrep/Gitleaks/OSV/Trivy · `QA-014` k6 load scripts · `QA-015` Lighthouse CI budgets · `QA-016` lefthook + `npm run check` · `QA-017` dev compose (Postgres/Redis/MinIO/Mailpit).
