# 19 — Prioritised Backlog

> **Status:** Draft v1 · **Source of truth for planning** until imported into the tracker (GitHub Projects/Linear).
> **Columns:** ID · Item · Pri (P0 = blocker / now, P1 = revamp core, P2 = differentiation, P3 = later) · Size (S ≤ 2d, M ≤ 1w, L ≤ 3w, XL > 3w) · Ph (phase, `18`) · Deps · Done when (acceptance summary) · Ref
> Every item also meets the global AC (`05`) and the Definition of Done (`16`).
> Items whose full detail lives elsewhere are listed with a pointer: **QA-*** (`16`), **DX-*** (`17`), **AI-*** (`12`).

---

## 0. Phase 0: Security hotfixes (do first, in this order)

| ID | Item | Pri | Size | Ph | Deps | Done when | Ref |
|---|---|:-:|:-:|:-:|---|---|---|
| SEC-001 | Fix reset-password OTP brute force (limiter on account, attempt counter, link-only for platform) | P0 | S | 0 | — | Brute-force test fails after 5 attempts; generic responses | `10` §0 |
| SEC-002 | Delete `GET /api/tenant/fleet/deliveries/sync` | P0 | S | 0 | — | Route gone; test asserts 404 | `10` §0 |
| SEC-003 | Add 21 missing tenant models to `STRICT_SCOPED`; `tenantId` on `DippingClosing`; remove/lock orphan fleet routes (`transactions` POST, `availability`, invitations, `deduct-shortage`, `deliveries/[id]/payments`) | P0 | M | 0 | QA-004 | Schema-vs-list test green; cross-tenant tests 404 | `10` §0 |
| SEC-004 | Cron auth: required secret, constant-time, POST | P0 | S | 0 | — | `Bearer undefined` rejected | `10` §0 |
| SEC-005 | DTO `select` for platform users; remove OTP logging in prod | P0 | S | 0 | — | No `passwordHash` in any response (test) | `10` §0 |
| SEC-006 | "Grant only what you hold"; no self-grant; super-admin targets protected | P0 | S | 0 | — | Escalation tests 403 | `10` §0 |
| SEC-007 | Station SoD: remove catch-all mobile equivalences for write keys; permission keys on sales-log POST, station expenses, tickets; reviewer ≠ recorder | P0 | M | 0 | mobile contract tests | SoD tests pass; mobile flows still work | `10` §0 |
| SEC-008 | Server-side price resolution for sales, session open, dispense; remove ₦750 fallback | P0 | M | 0 | — | Mismatched client price rejected | `10` §0 |
| SEC-009 | Paystack: unique reference, atomic balance updates, constant-time HMAC, settle-debt purpose, amount/currency check, server-built callback URLs | P0 | M | 0 | — | Duplicate webhook → single credit; settle-debt reduces debt | `10` §0 |
| SEC-010 | Dockerfile without secret ENVs; `.dockerignore` `.env*` | P0 | S | 0 | OPS-001 | Image inspect shows no secrets | `15` §3 |
| SEC-011 | Fail-closed host resolution (unknown host → 404, never platform) | P0 | S | 0 | — | Raw-IP request cannot reach platform context | `10` §0 |
| SEC-012 | Session hardening: hash tokens, host-only `__Host-` cookies, idle timeout, logout clears platform cookie | P1 | M | 1 | ID-003 | Cookies verified; DB stores hashes | `10` SEC-021 |
| SEC-013 | Normalise emails in auth; dummy argon2 on unknown users; remove public `/api/auth/workspaces` listing | P1 | S | 0 | — | Enumeration tests pass | `10` SEC-022 |
| SEC-014 | Security headers + nonce CSP | P1 | M | 1 | — | Headers present; CSP report-only → enforce | `10` SEC-028 |
| SEC-015 | Uploads: private evidence bucket, presigned POST with size/type limits, magic-byte check; drop Cloudinary signature route | P1 | M | 1 | OPS-009 | Evidence URLs expire; oversize rejected at edge | `10` SEC-024 |
| SEC-016 | Self-registration hardening (captcha, caps, reserved slugs, trial dates) | P1 | S | 1 | TEN-002 | Unlimited signup prevented | `10` SEC-026 |
| SEC-017 | Email templates via react-email with escaping; https links from `APP_URL` | P1 | S | 1 | — | No raw HTML interpolation | `10` §1 |
| SEC-018 | Trusted-proxy client IP helper used by all limiters/audit | P0 | S | 0 | — | Spoofed XFF ignored | `10` SEC-023 |

## 1. Operations & deployment (OPS)

| ID | Item | Pri | Size | Ph | Deps | Done when | Ref |
|---|---|:-:|:-:|:-:|---|---|---|
| OPS-001 | Multi-stage Dockerfile (web/worker/migrate targets), standalone output, non-root, tini | P0 | M | 0 | — | Images build in CI; < 300 MB web image | `15` §3 |
| OPS-002 | Health `/live` + `/ready` (generic body, deploymentId) | P0 | S | 0 | — | Swarm healthcheck uses `/live` | `15` §9 |
| OPS-003 | Migration baseline + `migrate deploy`; remove `db push` scripts; CI drift gate | P0 | M | 0 | QA-012 | Prod marked baselined; drift gate fails on schema-only edits | `15` §7 |
| OPS-004 | Shared PG: DB + roles (`owner/app/ro`), pool budget, single pool per process | P0 | S | 0 | — | Runtime role has no DDL; pool max configured | `15` §6 |
| OPS-005 | Traefik v3 wildcard router + DNS-01 (or Cloudflare origin cert), security/rate/body middlewares | P0 | M | 0 | DNS access | `*.domain` serves with valid cert; HSTS on | `15` §4 |
| OPS-006 | Dokploy apps (web ×2, worker), Swarm health/update/rollback config, resources | P0 | S | 0 | OPS-001 | Start-first rollout + auto-rollback demonstrated | `15` §9 |
| OPS-007 | CI release pipeline: build once → GHCR → migrate → deploy staging → smoke → approve → prod | P0 | M | 0 | QA-009/010 | Same digest in staging and prod | `15` §10 |
| OPS-008 | Dokploy DB backups → S3 + restore drill + freshness alert | P0 | S | 0 | — | Drill report with RTO | `15` §12 |
| OPS-009 | Object storage consolidation (shared S3; private + public buckets) | P1 | M | 1 | — | One provider; keys stored not URLs | `15` §5 |
| OPS-010 | Redis: ioredis client, ACL user, prefixes; `rate-limiter-flexible` replaces Upstash | P0 | M | 0 | — | Limits enforced on Dokploy Redis; fail-closed for auth | `15` §8 |
| OPS-011 | Observability: pino context + redaction, request IDs, GlitchTip, OTel traces, Alloy→Loki, uptime monitors, alert routing | P0/P1 | L | 0–1 | — | Dashboards + P1 alerts live | `15` §14, `14` §7 |
| OPS-012 | Env contract cleanup (`SKIP_ENV_VALIDATION`, remove unused vars, `APP_URL`, `NEXT_PUBLIC_S3_DOMAIN`) | P0 | S | 0 | — | `lib/env.ts` matches `15` §5 | `15` §5 |
| OPS-013 | Delete `/api/platform/backup` and dead backup/cron scripts | P0 | S | 0 | OPS-008 | Routes/scripts removed | `15` §8 |
| OPS-014 | Secrets rotation runbook + Dokploy hardening checklist | P1 | S | 1 | — | Runbook in `docs/runbooks` | `15` §11 |

## 2. Quality & dev workflow (pointers)
- **QA-001..017** (`16`): Vitest, Testcontainers, isolation suite, schema-scope test, Playwright, smoke journeys, axe, invariant property tests, CI workflows, release, nightly, migration check, security scanners, k6, Lighthouse CI, lefthook, dev compose. **P0:** QA-001..004, QA-009, QA-012, QA-013. **P1:** the rest.
- **DX-001..018** (`17`): skill intake, plugins, MCP config, 10 in-house skills, hookify guardrails, AGENTS.md rewrite, Dokploy MCP, Next upgrade evaluation. **P0:** DX-001..004, DX-015, DX-016.

## 3. Architecture foundation (ARCH)

| ID | Item | Pri | Size | Ph | Deps | Done when | Ref |
|---|---|:-:|:-:|:-:|---|---|---|
| ARCH-001 | `defineRoute`/`defineAction` (auth, scope, zod, CSRF auto, idempotency, rate-limit, envelope, errors) | P1 | L | 1 | SEC-* | 10 pilot routes migrated; contract tests | `08` §4 |
| ARCH-002 | Typed `DomainError` catalogue; Prisma error mapping (P2002→409, P2025→404) | P1 | S | 1 | ARCH-001 | No 500 for known errors | `08` §4 |
| ARCH-003 | Repositories per aggregate bound to tenant tx; lint boundaries (dependency-cruiser) | P1 | M | 1 | ARCH-001 | CI fails on forbidden imports | `08` §3 |
| ARCH-004 | State-machine helper + `state_transitions` table + generated contract tests | P1 | M | 1 | DM-001 | Used by StationDay and Trip | `08` §5 |
| ARCH-005 | Outbox table + relay + processed-events idempotency | P1 | M | 1 | OPS-010 | Events delivered at-least-once; dedupe verified | `08` §6 |
| ARCH-006 | Worker service skeleton + BullMQ queues + schedulers (tz Africa/Lagos) | P1 | M | 1 | ARCH-005 | Trials/subscriptions/retention jobs run | `15` §8 |
| ARCH-007 | Idempotency store + header handling (web + mobile) | P1 | M | 1 | ARCH-001 | Replays return the stored response | `08` §4 |
| ARCH-008 | `/api/v1` + OpenAPI from zod + generated client | P1 | M | 1 | ARCH-001 | Spec published; mobile uses SDK | `08` §7 |
| ARCH-009 | Offline sync endpoints (`sync/commands`, `sync/changes`) | P1 | L | 2 | ARCH-007/008 | Replay/conflict tests pass | `08` §8 |
| ARCH-010 | Caching: request memo + Redis cache for tenant/entitlements/grants/prices | P1 | M | 1 | OPS-010 | Duplicate tenant lookups gone | `08` §10 |
| ARCH-011 | Monorepo decision + move Expo app + shared contracts package | P1 | L | 1–2 | ADR-ARCH-02, repo access | Shared zod in both apps | `08` §8 |
| ARCH-012 | Composite tenant FKs + RLS pilot (3 contexts) with perf tests | P1 | L | 1 | DM-001 | RLS blocks cross-tenant in DB tests | `10` §2.3 |
| ARCH-013 | Webhook ingestion store (provider+eventId unique) + enqueue | P1 | S | 1 | ARCH-006 | Paystack processed in worker | `08` §7 |
| ARCH-014 | Outbound webhooks (signed, retried, delivery log) | P3 | M | 4 | ARCH-005 | Partners can subscribe | `08` §6 |

## 4. Data model & ledger (DM)

| ID | Item | Pri | Size | Ph | Deps | Done when | Ref |
|---|---|:-:|:-:|:-:|---|---|---|
| DM-001 | Money/Quantity/BusinessDate primitives + zod money; widen decimals | P1 | M | 1 | — | No `Number()` on money in new code (lint) | `09` §5 |
| DM-002 | Ledger tables, balance constraint trigger, immutability grants, periods + lock trigger | P1 | L | 1 | DM-001 | Unbalanced/closed-period posts impossible | `09` §4 |
| DM-003 | CoA seed per tenant + posting rules engine (pure functions + property tests) | P1 | L | 1 | DM-002 | INV tests pass | `09` §4.3 |
| DM-004 | Party + PartyRole model; dedupe assistant; migration from Customer/Client/Org/Supplier/Transporter | P1 | L | 2 | DM-002 | Balances from ledger; dedupe signed off | `09` §3.1 |
| DM-005 | Stock ledger (append-only) + book stock projection; stop writing `tank.currentLiters` from requests | P1 | M | 2 | DM-002 | Book = Σ movements invariant | `09` §4.4 |
| DM-006 | Weighted-average costing; remove 92% fallback | P1 | M | 2 | DM-005 | P&L COGS from movements | `09` §4.3 |
| DM-007 | Master data: Depot, Location, Lane, RateCard, Document; free-text clustering migration | P1 | L | 2 | — | No free-text depots/destinations in new trips | `09` §3.3 |
| DM-008 | Read models (`kpi_station_day`, `kpi_tenant_day`, `order_pnl_snapshot`, `ar/ap_ageing`, `ai_facts_daily`) + rebuild command | P1 | L | 2 | ARCH-005 | Dashboards read only from read models | `09` §6 |
| DM-009 | Opening-balance cut-over tooling + transporter recompute variance report | P1 | L | 2 | DM-003 | Finance sign-off per pilot tenant | `09` §8 |
| DM-010 | Partitioning for journal lines, stock movements, audit, outbox, deliveries | P2 | M | 2 | DM-002 | Monthly partitions + maintenance job | `09` §7 |
| DM-011 | Integrity job (nightly invariants → findings + alerts) | P1 | M | 2 | DM-003 | Findings dashboard | `09` §10 |
| DM-012 | Retire legacy (`TankDipping`, `DailyStockReport`, `ShiftLog`, `SalesLog*`, `Ticket`/`VarianceLog`, dead enums); archive views | P1 | L | 2 | STN-*, dual-run | Legacy writes removed; archive exports stored | `09` §8 |
| DM-013 | Missing indexes (Session, PasswordResetToken, ActivityLog trigram) + retention purges | P1 | S | 1 | — | Purge jobs running | `09` §7 |

## 5. Identity & access (ID) and Tenancy (TEN)

| ID | Item | Pri | Size | Ph | Deps | Done when | Ref |
|---|---|:-:|:-:|:-:|---|---|---|
| ID-001 | RBAC v2 catalogue (`resource:action`), one catalogue for web+mobile, migration of grants | P1 | L | 1 | SEC-007 | Old equivalences removed | `10` §2.2 |
| ID-002 | SoD rules + approval limits engine | P1 | M | 1 | ID-001 | Declarative rules tested | `10` §2.2 |
| ID-003 | Devices + hashed sessions + refresh tokens for mobile; session/device list UI | P1 | L | 1 | SEC-012 | Revoke device works | `10` §2.1 |
| ID-004 | Kiosk mode (device enrolment + PIN switching) | P1 | M | 2 | ID-003 | US-2.3 AC | `05` US-2.3 |
| ID-005 | TOTP MFA + step-up | P1 | M | 1 | — | Mandatory roles enforced | `05` US-2.2 |
| ID-006 | Offboarding flow (users & platform staff) | P1 | M | 1 | ID-003 | US-2.7 AC | `05` |
| ID-007 | Role drift report + re-apply | P2 | S | 2 | ID-001 | US-2.6 AC | `05` |
| ID-008 | Audited impersonation | P2 | M | 2 | ID-001 | US-1.4 AC | `10` §2.5 |
| TEN-001 | Entitlements service (plan, modules, limits, flags) enforced in guards | P1 | M | 1 | ARCH-001 | Status/trial/maintenance/portal/API flags enforced in APIs | `08` |
| TEN-002 | Tenant lifecycle machine + worker jobs + payment reactivation | P1 | M | 1 | ARCH-006 | L1 transitions tested | `06` L1 |
| TEN-003 | Tenant policies (tolerances, limits, measurement mode, tz/currency defaults NGN/Africa/Lagos) | P1 | M | 1 | — | Policies drive services | `09` §3.7 |
| TEN-004 | Tenant export + deletion (NDPA) | P2 | M | 2 | DM-* | US-1.7 AC | `10` §3 |

## 6. Station operations (STN), Inventory (INV), Pricing (PRC)

| ID | Item | Pri | Size | Ph | Deps | Done when | Ref |
|---|---|:-:|:-:|:-:|---|---|---|
| STN-001 | StationDay aggregate + machine + API (open/close/submit/review/approve/return/reopen/lock) | P1 | L | 2 | ARCH-004, DM-002 | L3 contract tests | `06` L3 |
| STN-002 | TankSession v2 + TankReading (strapping charts cm→L, water, temp/VCF) | P1 | L | 2 | STN-001 | US-3.1, US-3.10 | `05` |
| STN-003 | NozzleShift meter readings + attendant assignment | P1 | M | 2 | STN-001 | US-3.2 | `05` |
| STN-004 | Tender model (CASH/POS/TRANSFER/CLIENT_ACCOUNT/VOUCHER/CREDIT_SALE) + evidence | P1 | M | 2 | STN-001 | US-3.4 | `05` |
| STN-005 | Variance engine (book/dip/meter, tolerances) → exceptions | P1 | M | 2 | DM-005 | US-3.3 Gherkin passes | `07` W1 |
| STN-006 | Reconciliation board + bulk verify + return-for-fix (web) | P1 | L | 2 | STN-004 | US-3.5/3.6 | `11` §4.1 |
| STN-007 | Station App (Expo) updates for StationDay via `/api/v1` sync | P1 | XL | 2 | ARCH-009, ARCH-011 | Offline day close works on test devices | `08` §8 |
| STN-008 | Cash custody: safe drops, lodgements, cash-in-hand ledger | P1 | M | 2 | DM-003 | US-4.1 | `07` W2 |
| STN-009 | Shift handover | P2 | S | 2 | STN-003 | US-3.9 | `05` |
| STN-010 | Measurement-mode migration tool (DIP → HYBRID → METER) + dual-run diff report | P1 | M | 2 | STN-005 | Pilot diff explained | `07` W1 |
| STN-011 | Calibration/litre-test log + compliance pack | P2 | M | 3 | DM-007 | US-3.11, US-16.1 | `13` S5 |
| STN-012 | Attendant scorecards | P2 | S | 3 | STN-005 | `13` S4 | `13` |
| STN-013 | Generator & power log | P3 | S | 3 | — | `13` S8 | `13` |
| INV-001 | Receipt aggregate: arrival checks, before/after dips, three-way match, tolerance, attribution snapshot | P1 | L | 2 | DM-005, DM-007 | US-5.1/5.2 Gherkin passes | `06` L6 |
| INV-002 | Discharge during open session; remove quick-complete; reversal on cancel | P1 | M | 2 | INV-001 | US-5.3 | `07` W3 |
| INV-003 | Inter-station transfers | P2 | M | 2 | DM-005 | US-5.6 | `05` |
| INV-004 | Days-of-cover + reorder suggestions (worker forecast) | P2 | M | 3 | DM-008 | US-5.5 | `12` AX-4 |
| PRC-001 | PriceService (propose/approve/schedule/effective), single write path | P1 | M | 2 | ID-002 | Other price writes removed | `06` L16 |
| PRC-002 | Price segments + interim reading prompt at effective time | P1 | M | 2 | PRC-001, STN-001 | US-6.2 | `07` W4 |
| PRC-003 | Price history & margin impact view | P2 | S | 3 | PRC-001 | US-6.3 | `05` |

## 7. Fleet (FLT)

| ID | Item | Pri | Size | Ph | Deps | Done when | Ref |
|---|---|:-:|:-:|:-:|---|---|---|
| FLT-001 | Order aggregate with derived status, approvals, amendments | P1 | M | 2 | ARCH-004 | US-8.1/8.3 | `06` L7 |
| FLT-002 | Trip aggregate (states + timestamps, legs used, settings snapshot) | P1 | L | 2 | DM-007 | L8 contract tests | `06` L8 |
| FLT-003 | Dispatch board + server checks (capacity, double-booking, docs) | P1 | L | 2 | FLT-002 | US-8.2 | `11` §4.3 |
| FLT-004 | Delivery types (station receipt / customer drop / ex-depot) + volume invariant | P1 | M | 2 | FLT-002, INV-001 | Invariant tests pass | `07` W7 |
| FLT-005 | Settlement service (single formula) + statements + transporter balances | P1 | L | 2 | DM-003 | US-10.1/10.2 Gherkin passes | `07` W8 |
| FLT-006 | Incidents & loss events with economic impact | P1 | M | 2 | FLT-002 | US-9.5 | `06` L8 |
| FLT-007 | Document expiry tracking + dispatch blocking | P1 | M | 2 | DM-007 | US-10.4 | `06` L20 |
| FLT-008 | Depot stock & exposure; stock in transit | P2 | M | 2 | DM-003 | US-8.4 | `13` F5 |
| FLT-009 | Lane analytics, turnaround, demurrage | P2 | M | 3 | FLT-002 | US-9.6 | `13` F6 |
| FLT-010 | Trip advances & settlement | P2 | M | 3 | FLT-005 | US-9.4 | `13` D2 |
| FLT-011 | Driver PWA + WhatsApp check-ins/POD | P2 | L | 3 | NOT-004 | US-9.1–9.3 | `13` D1 |
| FLT-012 | Transporter portal | P3 | L | 4 | ID-001, FLT-005 | US-10.3 | `13` F3 |
| FLT-013 | Delete dead fleet code paths (`lib/fleet/financials.ts`, duplicate `POST /transports`) after migration | P1 | S | 2 | FLT-002 | Removed | `03` |

## 8. Commercial / clients (COM) and Finance (FIN)

| ID | Item | Pri | Size | Ph | Deps | Done when | Ref |
|---|---|:-:|:-:|:-:|---|---|---|
| COM-001 | Client account lifecycle + KYC + tenant approval | P1 | M | 2 | DM-004 | US-11.1 | `06` L14 |
| COM-002 | Fuel authorisation (rotating QR/PIN), limits in tenant tz, approvals, atomic balances | P1 | L | 2 | COM-001, PRC-001 | US-11.2/11.3 Gherkin passes | `07` W5 |
| COM-003 | Client users & roles | P2 | M | 2 | COM-001 | US-11.6 | `05` |
| COM-004 | Client portal v2 (shell, statements, invoices, payments, analytics) | P2 | L | 3 | COM-002, FIN-002 | US-11.5/11.7 | `11` §4.5 |
| COM-005 | Offline prepaid allowance at the pump | P2 | M | 3 | COM-002, ARCH-009 | Overdraw → exception | `07` W5 |
| FIN-001 | Billing cycle invoices + numbering per tenant + PDF | P1 | M | 2 | DM-003 | US-12.1 | `06` L15 |
| FIN-002 | Payments & allocation (Paystack verify, oldest-first, overpayment credit) | P1 | M | 2 | ARCH-013 | US-12.2 | `07` W6 |
| FIN-003 | Credit hold + dunning schedule | P1 | M | 2 | FIN-001 | US-12.5 | `07` W6 |
| FIN-004 | Expense approval chain (thresholds, SoD, payment step, owner drawings) | P1 | M | 2 | ID-002, DM-003 | L11 tests | `06` L11 |
| FIN-005 | Month-end close checklist + period lock UI | P1 | M | 2 | DM-002 | US-13.2 | `07` W9 |
| FIN-006 | P&L station/order/consolidated with transfer elimination | P1 | L | 2 | DM-008, ADR-DM-03 | US-13.3 | `09` §3.4 |
| FIN-007 | Bank statement import + matcher + reconciliation UI | P2 | L | 3 | DM-003 | US-4.3 | `13` B1 |
| FIN-008 | POS terminal register + settlement matching | P2 | M | 3 | FIN-007 | US-4.5 | `05` |
| FIN-009 | Paystack subaccounts/split + DVA | P2 | L | 3 | ADR-PAY-01 | US-11.8 | `13` B3/C3 |
| FIN-010 | Accounting exports (CSV/XLSX) | P2 | S | 3 | DM-003 | US-13.4 | `13` B4 |
| FIN-011 | Tax: VAT/WHT rules; NRS e-invoice adapter | P3 | L | 4 | FIN-001 | US-16.2 | `13` B2 |

## 9. Exceptions (EXC), Notifications (NOT), Command (CMD), Platform (PLAT)

| ID | Item | Pri | Size | Ph | Deps | Done when | Ref |
|---|---|:-:|:-:|:-:|---|---|---|
| EXC-001 | Exception aggregate + routing rules + SLA + escalation + typed resolutions | P1 | L | 2 | ARCH-004, DM-003 | US-7.1 | `06` L13 |
| EXC-002 | Equipment fault → repair → pump ACTIVE | P2 | S | 2 | EXC-001 | US-7.4 | `05` |
| NOT-001 | Notification pipeline v2 (queue, retries, provider receipts, DLQ, honest statuses) | P0/P1 | M | 1 | ARCH-006 | L18 states | `06` L18 |
| NOT-002 | Push token lifecycle (device-bound, prune on receipts, remove on logout/ban) | P0 | S | 1 | ID-003 | No pushes after logout | `03` H11 |
| NOT-003 | Preference centre + quiet hours | P1 | M | 2 | NOT-001 | US-15.1 | `05` |
| NOT-004 | WhatsApp BSP + SMS provider adapters (shared notification service if it supports them) | P2 | L | 3 | NOT-001 | Templates approved; delivery receipts | `13` D1 |
| NOT-005 | Signed actionable deep links (approve from notification) | P2 | M | 3 | ID-005 | US-15.3 | `05` |
| NOT-006 | SSE real-time inbox counts via Redis pub/sub | P2 | M | 2 | OPS-010 | Live badges | `11` §6 |
| CMD-001 | Command Center v1 on read models | P1 | L | 2 | DM-008 | US-14.1 | `11` §4.4 |
| PLAT-001 | Tenant health & usage dashboard | P2 | M | 2 | DM-008 | US-1.3 | `05` |
| PLAT-002 | Lead → tenant conversion; `/demo` reachable; honeypot + captcha | P1 | S | 1 | TEN-002 | US-1.1 | `05` |
| PLAT-003 | Onboarding wizard + Excel imports | P1 | L | 2 | DM-004, DM-007 | US-17.1/17.2 | `07` W10 |
| PLAT-004 | Landing: static/cached, opt-in partners, SEO files, store links | P1 | S | 0–1 | — | No DB queries per hit | `14` H-8 |

## 10. UX, accessibility, i18n, performance (UX, A11Y, I18N, PERF)

| ID | Item | Pri | Size | Ph | Deps | Done when | Ref |
|---|---|:-:|:-:|:-:|---|---|---|
| UX-001 | Design tokens (brand, semantic, field theme, type scale ≥ 12 px) | P1 | M | 1 | — | Tokens in Tailwind theme; contrast tests | `11` §5.1 |
| UX-002 | DS components v1 (DataTable v2, Field, Money/Litres inputs, StatusBadge, EmptyState, ErrorState, EvidenceViewer, CameraCapture, AlertDialog usage) | P1 | XL | 1 | UX-001 | Storybook with a11y checks | `11` §5.2 |
| UX-003 | Workspace shell: lenses, scope chip, route restructure + redirects, settings for all tenants, mobile nav | P1 | L | 1 | UX-002 | IA per `11` §3.2 | `11` §3 |
| UX-004 | Role homes ("Today") + task inbox | P1 | L | 2 | CMD-001, EXC-001 | `11` §3.3 | `11` |
| UX-005 | ⌘K entity search + actions | P2 | M | 2 | — | Plates/waybills/orders searchable | `11` §3.4 |
| UX-006 | API client hardening + idempotency keys from web + TanStack Query for client lists | P0/P1 | M | 0–1 | ARCH-007 | No stuck spinners; dispense retry safe | `11` §6 |
| UX-007 | `lib/format` (Intl + date-fns-tz, tenant currency/tz) + replace hard-coded ₦/dates | P1 | M | 1 | TEN-003 | No hydration mismatches | `11` §5.3 |
| UX-008 | Split the 6 largest client components into RSC + islands | P1 | L | 2 | ARCH-001 | Each file < 400 lines | `11` §6 |
| UX-009 | Route states: module `error.tsx`/`not-found`, skeletons, Suspense tiles | P1 | S | 1 | — | Fleet errors stay in shell | `11` §6 |
| UX-010 | Server PDFs (invoice, waybill, receipt, statement) with QR verify + share links | P2 | M | 2 | ARCH-006 | One print mechanism | `11` §6 |
| UX-011 | Dead code & dependency removal (tabler, leaflet, base-ui, hugeicons → lucide, starter SVGs) | P1 | M | 1 | — | Bundle analyzer shows reduction | `11` §5.2 |
| UX-012 | PWA (manifest, SW, offline banner, outbox) for web field screens | P2 | M | 2 | UX-006 | Dispense/receipt queue offline | `11` §6 |
| A11Y-001 | Fix A1–A15 (row links, dialogs, sort, labels, icon names, contrast, field errors, focus, skip link, titles, reduced motion, status badges, tabs, targets) | P1 | L | 1–2 | UX-002 | 0 serious/critical axe issues on key journeys | `11` §7 |
| A11Y-002 | jsx-a11y lint + axe in e2e + manual SR passes per phase | P1 | S | 1 | QA-007 | CI gate | `11` §7.2 |
| I18N-001 | String extraction (all new screens), error code catalogue, per-user locale | P1 | L | 2 | UX-002 | ≥ 90% of new UI strings in catalogues | `11` §8 |
| I18N-002 | `pcm` + `ha` catalogues (Station App first), then `yo`/`ig` | P2 | M | 2–3 | I18N-001 | Native-speaker review done | `11` §8 |
| PERF-001 | Fix hotspots H-1…H-14 (pagination, read models, memo, layouts Promise.all, geo JSON off client bundle) | P0/P1 | L | 0–2 | DM-008 | `14` §3 checklist done | `14` §3 |
| PERF-002 | Synthetic scale seed + k6 scenarios + budgets in CI | P1 | M | 2 | QA-014 | SLOs met in staging | `14` §6 |

## 12. Subdomains (DOM) & Platform Console (CON) — see `22`

| ID | Item | Pri | Size | Ph | Deps | Done when | Ref |
|---|---|:-:|:-:|:-:|---|---|---|
| DOM-001 | Host map from env (`APP_DOMAIN`, `PLATFORM_HOST`, `ACCOUNT_HOST`, `API_HOST`) + typed resolver (exact match, fail closed) | P0 | S | 0 | SEC-011 | Unit tests for every host class | `22` §1 |
| DOM-002 | Proxy: per-host route allow-lists (console only on `admin.`, platform API 404 elsewhere, api. only v1/webhooks) | P0 | M | 0–1 | DOM-001 | Route-matrix tests | `22` §1 |
| DOM-003 | Reserved slugs enforced at signup/rename | P0 | S | 0 | — | Reserved list test | `22` §1 |
| DOM-004 | Host-only `__Host-` cookies per surface | P1 | S | 1 | SEC-012 | No Domain= cookies | `22` §1 |
| DOM-005 | Cross-host one-time hand-off (`app.` → tenant) | P1 | M | 1 | DOM-004 | Code single-use, 60 s | `22` §1 |
| DOM-006 | Dev `*.localhost` support + docs | P1 | S | 0 | DOM-001 | Works in dev | `22` §1 |
| CON-001 | Console shell on `admin.`: staff RBAC roles, mandatory MFA, idle timeout, IP allowlist option | P1 | L | 1 | ID-005 | Roles enforced | `22` §2.1 |
| CON-002 | Overview metrics (MRR, trials, churn, past-due, health) | P1 | M | 1–2 | BIL-004 | Numbers reconcile with invoices | `22` §2.2 |
| CON-003 | Tenant 360° + lifecycle actions (state machine, reasons, four-eyes) | P1 | L | 1 | BIL-012 | L1 v2 tests | `22` §2.2 |
| CON-004 | Billing ops (plans, coupons, invoices, payments queue, credits, settlements) | P1 | L | 1–2 | BIL-* | Console flows | `22` §2.2 |
| CON-005 | Announcements (in-app banners by segment, schedule) | P1 | M | 1 | — | Banner shown to segment | `22` §2.2 |
| CON-006 | Broadcasts (email/WhatsApp/in-app/push), throttled queue, delivery stats | P1 | L | 2 | NOT-001 | Stats per campaign | `22` §2.3 |
| CON-007 | Template manager (versioned, locales, variable lint) | P1 | M | 1–2 | — | Templates used by billing comms | `22` §2.2 |
| CON-008 | Changelog / What's new | P2 | S | 2 | CON-005 | In-app feed | `22` §2.2 |
| CON-009 | Support desk (tickets from in-app/email/WhatsApp, SLA, macros) | P2 | L | 2 | NOT-004 | Ticket flow | `22` §2.2 |
| CON-010 | Leads pipeline + convert to tenant | P1 | S | 1 | — | Uses DemoRequest | `22` §2.2 |
| CON-011 | Operations: queues, schedules, webhooks replay, feature flags, kill switches, maintenance | P1 | L | 1–2 | ARCH-006 | Actions audited | `22` §2.2 |
| CON-012 | Security & audit (platform audit log, impersonation log, DSR tracker) | P1 | M | 1 | ID-008 | Immutable log | `22` §2.2 |
| CON-013 | AI ops page | P2 | S | 3 | AI-001 | Usage per tenant | `22` §2.2 |
| CON-014 | Console settings (staff, MFA policy, legal docs versions, integration status) | P1 | M | 1 | CON-001 | Status only, no secrets | `22` §2.2 |

## 13. Self-serve lifecycle (SS) & Billing on Yusr (BIL) — see `23`

| ID | Item | Pri | Size | Ph | Deps | Done when | Ref |
|---|---|:-:|:-:|:-:|---|---|---|
| BIL-001 | Yusr client (idempotency, retries, timeouts) + webhook verifier passing the official test vector | P0 | S | 0–1 | — | Unit tests green | `23` §4 |
| BIL-002 | Webhook ingestion: raw body, verify, `webhook_event` dedupe, enqueue, 200 < 10 s | P0 | S | 1 | BIL-001 | Duplicate events ignored | `23` §4 |
| BIL-003 | Billing schema (plans, versions, add-ons, subscriptions, invoices in kobo, attempts, credit ledger) + migration from TenantSubscription | P1 | M | 1 | OPS-003 | Migration + backfill | `23` §4 |
| BIL-004 | Plans/add-ons/coupons catalogue + bootstrap seed (DRAFT prices) | P1 | M | 1 | BIL-003 | Seeded, editable in console | `23` §2 |
| BIL-005 | Entitlements v2 (plan+addons+overrides) enforced in guards + UI upsell | P1 | M | 1 | TEN-001 | Limits enforced | `23` §2 |
| BIL-006 | Invoice builder (VAT, numbering, PDF via Gotenberg) | P1 | M | 1 | BIL-003 | PDF renders | `23` §2 |
| BIL-007 | Checkout: hosted (`checkout_url`) + in-app transfer details + realtime/poll status | P1 | M | 1 | BIL-001 | Paid → active without staff | `23` §3.1 |
| BIL-008 | Renewal generation T-7, re-issue on expiry, dunning schedule | P1 | M | 1 | ARCH-006 | Jobs tested with fake clock | `23` §3.2 |
| BIL-009 | Tenant credit wallet (top-up, auto-settle renewals, over/late payments to credit) | P1 | M | 1–2 | BIL-003 | Append-only ledger | `23` §3.2 |
| BIL-010 | Plan change + add-on quantity with proration | P1 | M | 2 | BIL-006 | Proration tests | `23` §3.3 |
| BIL-011 | Cancellation, export, deletion flows | P1 | M | 2 | TEN-004 | Owner can leave unaided | `23` §3.4 |
| BIL-012 | Lifecycle state machine L1 v2 + read-only enforcement per state | P0/P1 | M | 1 | ARCH-004 | Transition tests | `23` §1 |
| BIL-013 | Lifecycle comms templates (trial reminders, invoices, dunning, suspension, win-back) | P1 | S | 1–2 | CON-007 | All events covered | `23` §1 |
| BIL-014 | Console billing ops + payment exceptions queue | P1 | M | 2 | CON-004 | Late/under/over handled | `23` §3.5 |
| BIL-015 | Settlement reconciliation (`settlement.completed`) | P2 | S | 2 | BIL-002 | Fees/net reconcile | `23` §3.5 |
| BIL-016 | Tenant BYO Yusr (encrypted keys, per-tenant webhook) for client collections; remove Paystack | P1 | L | 2 | D-05/D-06 | Paystack code removed | `23` §5 |
| SS-001 | Signup v2 (captcha, disposable-email block, email OTP, rate limits) | P0/P1 | M | 1 | SEC-016 | Abuse tests | `23` §3.1 |
| SS-002 | Workspace wizard (slug availability, modules, suggested plan) | P1 | M | 1 | DOM-003 | Wizard e2e | `23` §3.1 |
| SS-003 | Cross-host hand-off to tenant | P1 | S | 1 | DOM-005 | — | `22` |
| SS-004 | Onboarding checklist | P1 | M | 2 | PLAT-003 | Checklist completes | `07` W10 |
| SS-005 | In-app limit prompts + upgrade CTA | P1 | S | 1–2 | BIL-005 | Shown at limit | `23` §2 |
| SS-006 | Billing pages in tenant app (plan, invoices, pay, credit, cancel) | P1 | M | 1 | BIL-007 | Self-serve e2e | `23` §3 |


## 11. AI (pointers to `12`)
**AI-001..005** (P1, Ph1): gateway + metering, tenant AI settings + kill switch, prompt registry, eval harness, DPIA. **AI-010..012** (P1, Ph3): POS/transfer OCR, waybill OCR, duplicate receipts. **AI-020..021** (P1, Ph3): fact-sheet builder, Morning Brief batch. **AI-030..032** (P2, Ph3): semantic tools v1, copilot panel, exception explainer. **AI-040..042** (P2, Ph3): WhatsApp channel, forecasting, risk radar. **AI-050..052** (P3, Ph4): MCP server, proposals framework, board pack agent.

---

## Top 20 items by order of execution (first 8 weeks)

1. SEC-001 · 2. SEC-002 · 3. SEC-011 · 4. SEC-003 (+QA-004) · 5. SEC-004 · 6. SEC-005 · 7. SEC-006 · 8. SEC-007 · 9. SEC-008 · 10. SEC-009 · 11. SEC-018 · 12. OPS-001/SEC-010 · 13. OPS-004/OPS-003 · 14. OPS-005/OPS-006/OPS-007 · 15. OPS-008 · 16. OPS-010 · 17. QA-001/002/003/009 · 18. OPS-011 (minimum: logs + errors + uptime) · 19. NOT-002 · 20. ARCH-001/ARCH-005/ARCH-006 kick-off
