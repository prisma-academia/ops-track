# 03 — Current-State Audit (As-Is)

> **Status:** Draft v1 (2026-12-22) · **Method:** read-only review of the repo at `076b8ac` (main). Five parallel audits (platform/security, station, fleet, client portal + infra, frontend), with the critical findings re-verified by hand. Nothing was built or executed; `node_modules` is not installed.
> **Feeds:** `04` gaps, `10` security, `18` Phase 0.
> **Citations:** `path:line` as of `076b8ac`. Line numbers drift; search for the symbol if a line has moved.

---

## 1. What OpsTrack is today

A **multi-tenant SaaS for Nigerian downstream fuel businesses** with two modules sold separately:

| Module | Who | What it does today |
|---|---|---|
| **Station** (retail) | Station owners, managers, cashiers (via a separate Expo app), back-office reviewers | Tank/pump/nozzle setup; **dip-based** sales: dipping sessions → closings → sales logs with POS/transfer payment evidence → per-payment review; price control; waybill receipt with before/after dips; expenses; tickets/variances; bank accounts; B2B client accounts with wallet + dispense terminal; station P&L |
| **Fleet** (haulage & trading) | Owner, fleet manager, accountant | Supplier orders → transports (trucks, drivers, transporters) → deliveries to stations/customers (creates waybills on station side) → payments in/out on a shared `Transaction` ledger → order P&L ("attribution" mode), transporter fees and shortage deductions |
| **Platform** | OpsTrack staff | Tenant provisioning, trials/subscriptions (manual), demo requests, platform users, role templates, activity, health, DB backup |
| **Client portal** (`/c` on tenant host) | B2B fuel customers | Signup, vehicles, drivers, wallet top-up (Paystack), last 20 dispenses/ledger lines |

**The differentiator that already exists:** fleet deliveries automatically create station-side waybills, and station retail cash is matched back to fleet deliveries by FIFO waybill drawdown (`lib/fleet/delivery-station-collection.ts:24-30`). This "depot-to-nozzle" linkage is rare among competitors and should anchor the revamp (`02`).

---

## 2. Architecture as-is

```mermaid
flowchart TB
  subgraph Clients
    WEB[Web: platform / tenant admin / client portal]
    MOB[Expo mobile app<br/>separate repo<br/>x-mobile-app + Bearer]
  end
  subgraph Next["Next.js 16.2 app (single process)"]
    PX[proxy.ts<br/>host → platform / tenant /admin / client /c rewrite<br/>skips /api]
    PG[Server components pages<br/>~522 tsx, mostly client components]
    API[~144 route handlers under app/api<br/>requirePlatformActor / requireTenantActor / requireClientActor]
    LIB[lib/*<br/>fleet, station, sales, inventory, finance, auth, db]
    EXT[Prisma client extension<br/>tenantId injection for STRICT_SCOPED models]
  end
  subgraph Data
    DB[(PostgreSQL<br/>~66 models, schema via db push)]
    UP[(Upstash REST Redis<br/>auth rate limit only, fails open)]
    S3[(S3/MinIO or Cloudinary<br/>public URLs)]
  end
  EXTSVC[SMTP · Expo push · Paystack · cron routes nobody calls]
  WEB --> PX --> PG
  WEB --> API
  MOB --> API
  PG --> LIB --> EXT --> DB
  API --> LIB
  API --> UP
  API --> S3
  API --> EXTSVC
```

**Stack:**
- Next.js 16.2.6 (App Router, `proxy.ts`), React 19.2.4, Tailwind v4.
- shadcn (radix + base-ui both installed).
- Prisma 7.8 (`prisma-client` generator → `lib/generated/prisma`, `@prisma/adapter-pg`).
- zod 4, next-intl, pino, nodemailer, argon2, recharts.
- Upstash ratelimit (REST), AWS S3 SDK + Cloudinary, Paystack, expo-server-sdk.
- Three icon libraries, two map libraries.

**Request lifecycle:**
1. `proxy.ts` resolves the host (`lib/auth/context.ts`) and rewrites.
2. Pages call `requireExistingTenant` / `requireTenantPage`.
3. API handlers call `require*Actor`, which loads the session (opaque DB id), reloads the user, checks the module and permission, and calls `enterContext`.
4. The Prisma extension adds `tenantId` for listed models, falling back to cookie/host resolution when no context is bound.

---

## 3. Scorecard

Scale: 1 = absent/broken · 3 = partial · 5 = production-grade.

| Dimension | Score | Evidence |
|---|:-:|---|
| **Tenant isolation** | **1** | Fail-open host resolution; 21 tenant-owned models outside the guard (whole fleet + inventory core); verified cross-tenant read/write endpoints (`10` SEC-002/003/011) |
| **AuthN / sessions** | 2 | argon2id, password history, lockout ✔; reset-OTP brute force (SEC-001), plaintext session ids, apex-scoped platform cookie, no MFA |
| **AuthZ / SoD** | 1 | Same grant submits and approves cash; unguarded expense approval; any mobile permission dispenses on credit; self-escalation via `users:write` |
| **Domain integrity (money & volume)** | 1 | Client-supplied prices; duplicate SALE movements; `netTransportFeePaid` has two meanings; 5 deduction formulas; 4 inflow paths; balances by read-modify-write; JS float money; hard deletes |
| **Lifecycles / workflow** | 2 | Statuses mostly hand-set and unconstrained (`06`); good intent in waybill/dip flows; approval gates stall operations |
| **Data model** | 2 | Rich, but duplicated (3 counterparty models, legacy + new dip models, denormalised payment copies), drifted migrations, no ledger accounts |
| **API design** | 2 | Two response envelopes, 14 raw `NextResponse`, P2002→500, inconsistent zod coverage, no versioning, no idempotency keys (except some mobile `clientId`) |
| **Background processing** | 1 | None; crons unscheduled; notifications synchronous; webhook processed inline |
| **Observability** | 1 | pino without context/redaction; 44 `console.*`; no error tracking, metrics or traces; health leaks errors |
| **Deployment** | 1 | Baked secrets, root, single stage, `db push`, Traefik v2 labels, HTTP-01 for wildcard |
| **Performance / scalability** | 2 | Unbounded list/report queries; ~17-query overview; 3–4 duplicate tenant lookups per render; no caching; two pg pools |
| **Testing / CI** | 1 | 4 unit test files (17 cases, fleet pure functions); no CI |
| **UX / IA** | 2–3 | Functional back office with modern components; giant client components (1,000–1,500 lines); mock-data analytics pages; fake chart bars; no reconciliation workspace (details in `11`) |
| **Accessibility** | 1–2 | e.g., client dashboard has 0 `aria-*` in 1,235 lines; hand-made modals without focus traps (full audit in `11`) |
| **i18n / localisation** | 1 | 4 of ~522 tsx files translated; UTC everywhere; tenant default currency `USD`, timezone `UTC` |
| **Compliance** | 1 | No NDPA artefacts, retention, export/delete; landing page publishes tenant names/logos; NRS e-invoice fields absent |
| **AI** | 0 | None |

---

## 4. Ranked findings

### 4.1 🔴 Critical (fix before anything else; see `10` §0 for the hotfix track)

| # | Finding | Evidence |
|---|---|---|
| C1 | **Reset-password OTP brute force → account takeover (incl. super admin).** The rate-limit key contains the guessed code; there is no attempt counter. | `app/api/auth/reset-password/route.ts:37-39` ✅, `lib/auth/password-reset-otp.ts:53-66` ✅ |
| C2 | **Tenant isolation fails open.** Unknown/absent host → *platform* → unfiltered queries. Only 3 of 129 tenant routes run inside an explicit context. Fleet, inventory and stock models are outside `STRICT_SCOPED`. `DippingClosing` has no `tenantId`. | `lib/auth/context.ts:21-29`, `lib/db/resolve-context.ts:472-473`, `lib/db/extension.ts:105-107`, `lib/db/scoped-models.ts` ✅ |
| C3 | **Unauthenticated mutating GET** `fleet/deliveries/sync` rewrites deliveries across all tenants by guessing matches. | `app/api/tenant/fleet/deliveries/sync/route.ts` ✅ |
| C4 | **Cross-tenant leaks/writes**: `availability` lists all tenants' trucks/drivers; `transactions` POST overwrites a foreign delivery; invitation create/accept look up by id only; sales-log create links a closing by id with no tenant check; session idempotency by `clientId` can return another tenant's session. | `fleet/availability/route.ts:13,27` ✅, `fleet/transactions/route.ts:103-118`, `fleet/orders/[id]/invitations/route.ts:22`, `stations/[id]/sales-logs/route.ts:143,274-277`, `dipping-sessions/route.ts:151-159` |
| C5 | **Cash segregation of duties broken.** `mobile.reports:write` satisfies `TENANT_SHIFTS_WRITE` (approve payments); Cashier role approves; no reviewer ≠ recorder check. | `lib/auth/permissions.ts:116-151` ✅, `.../payments/[paymentId]/route.ts:26` ✅ |
| C6 | **Unguarded money routes**: station expense PATCH (approve, arbitrary bank account) and sales-log POST have no permission key. Any mobile grant can dispense on client credit. | `stations/[id]/expenses/[expenseId]/route.ts:23,40-46` ✅, `sales-logs/route.ts:128` ✅, `permissions.ts:150` ✅ |
| C7 | **Approved sales can be rewritten**: session `/correct` isn't owner-gated or APPROVED-guarded; payment APPROVED→REJECTED→APPROVED writes a duplicate SALE movement. | `dipping-sessions/[sessionId]/correct/route.ts:25,46-75`, `payments/[paymentId]/route.ts:76-109` |
| C8 | **Client-controlled prices** on sale create, session open (also writes `PriceControl`), and client dispense (terminal falls back to ₦750). | `sales-logs/route.ts:234`, `dipping-sessions/route.ts:140-147`, `clients/dispense/route.ts:16,179`, `dispense-terminal.tsx:80` |
| C9 | **Transporter money corrupted**: `netTransportFeePaid` is written as "net payable" and as "paid so far"; 5 deduction formulas; payment validation ignores deductions. | `transports/[id]/route.ts:214-217`, `lib/fleet/transport-volume.ts:182-186`, `payments/outflow/transport/route.ts:185`, `lib/fleet/transport-deductions.ts:72`, `transport-fees.ts:122-148` |
| C10 | **Client balances**: "Settle Debt" credits the deposit instead of reducing debt; webhook and dispense lose updates (absolute writes outside the transaction); webhook idempotency has no unique key. | `client-portal-dashboard.tsx:575-584`, `client/wallet/fund/route.ts:35-39`, `webhooks/paystack/route.ts:40-84`, `schema.prisma:501` |
| C11 | **Cron auth bypass** (`Bearer undefined`) and **trials never expire** (no scheduler; self-registered tenants get no trial dates). | `platform/cron/*/route.ts:11-12` ✅, `auth/register/verify/route.ts:60-74` |
| C12 | **Secrets**: `passwordHash` returned by `GET /api/platform/users`; OTPs logged to stdout; dummy secrets baked into the image; `.dockerignore` leaks `.env.local`/`.env.production`. | `platform/users/route.ts:31-36` ✅, `lib/auth/otp.ts:32-34`, `Dockerfile:13-24`, `.dockerignore` |
| C13 | **Privilege escalation**: `platform.users:write` can grant itself everything (incl. full DB dump); tenant `users:write` can self-apply Owner/Admin templates. | `platform/users/[id]/permissions/route.ts:15-31`, `tenant/users/[id]/apply-role/route.ts:13-50` |

### 4.2 🟠 High

| # | Finding | Evidence |
|---|---|---|
| H1 | **No book inventory**: `tank.currentLiters` is overwritten from the last dip + deliveries; SALE movements don't change the balance; `balanceAfter` meaningless; negatives clamped; dashboard **writes during render** to "fix" negative tanks | `lib/inventory/tank-balance.ts:153-205`, `stock-movement-service.ts:48-52,98-110`, `(dashboard)/page.tsx:259-267` |
| H2 | **Sales are dip-based, not meter-based**: theft/leak/evaporation become "sales", then cash "shortage"; `ShiftLog`/meter code exists with no UI and no effect | `lib/dipping/expected-opening.ts:81-86`, `shifts/[shiftId]/reconcile/route.ts:51-88` |
| H3 | **Revenue ledger wrong**: `STATION_SALE` transactions written at creation (before approval), never reversed on reject/edit; orphaned rows surface as unexplained inflows | `sales-logs/route.ts:266`, `lib/finance/finance-service.ts:12-76`, `lib/bank-accounts/bank-account-details.ts:146-152` |
| H4 | **APPROVED ignores amount**: a short sale can be APPROVED; no CASH tender; cash shortfalls become "debt" child sales | `lib/sales/payments.ts:50-59`, `schema.prisma:736-739` |
| H5 | **Payments integrity (fleet)**: 4 inflow paths with 3 "paid" rules, no idempotency, read-then-write, hard deletes with hand-written reversal | `payments/inflow:123,129`, `deliveries/[id]/payments:63`, `transactions`, `payments/[id]/route.ts:291` |
| H6 | **Order P&L errors**: origin-to-depot fee never a cost; order-linked expenses excluded; maintenance double-counted; lost litres counted as stock; settings read at report time rewrite history | `lib/fleet/order-pnl-summary.ts:59,200,271,278-293,418-420`, `lib/tenant/settings.ts:49` |
| H7 | **Internal transfers booked as sales**: deliveries to INTERNAL-org stations produce receivables and fleet margin; station then books retail margin on the same litres (intent unconfirmed) | fleet report §1 |
| H8 | **Non-atomic multi-writes**: delivery PATCH, transport PATCH, waybill quick-complete, deduct-shortage | `deliveries/[id]/route.ts:256-345`, `waybills/[id]/route.ts:177-269` |
| H9 | **Org/station scoping not enforced in APIs** (`Station.staff` unused; org scope only on lists) | `lib/auth/guards.ts:51-106`, `lib/auth/org-scope.ts:24` |
| H10 | **Uploads**: Cloudinary signature covers timestamp only; all objects public (receipts, IDs); presigned PUTs unbounded; `/upload/direct` buffers the body before the size check | `upload/signature/route.ts:35-38`, `lib/storage/s3.ts:110-118`, `upload/direct/route.ts:30-64` |
| H11 | **Notifications synchronous** in the request; SENT regardless of outcome; SMS/WhatsApp stubbed; push tokens never pruned/removed | `lib/notifications/dispatch.ts:202-266`, `lib/notifications.ts`, `users/me/push-token/route.ts` |
| H12 | **Backups broken** (empty 200), migrations via `db push` with drift, rate limiting off on Dokploy | `lib/db/backup.ts:138-140`, `package.json:10-16`, `lib/auth/rate-limit.ts` |
| H13 | **Invoicing absent**: no code creates `ClientInvoice`; approval rules, client daily max, driver PIN unenforced | `dispense/route.ts`, `schema.prisma:442` |

### 4.3 🟡 Medium (selection)

| Area | Findings |
|---|---|
| Time | No timezone handling: "today" windows use server midnight (UTC) → 00:00–01:00 WAT activity lands on the previous day; `logDate` freely back/future-dated; tenant defaults `USD`/`UTC` (`lib/tenant/settings.ts:42-44`) |
| Offline replay | duplicate `id` → P2002 → generic 500; session replay creates a duplicate `PriceControl` before the idempotency check |
| Performance | unbounded: sales-reports page (all logs + nested closings), dippings page, waybill profit, fleet P&L report, payments page, transport report; overview ~17 queries; order detail truncates at 100 transports silently |
| Legacy | `TankDipping` + `DailyStockReport` still writable alongside sessions; mock-data Commercial/Operations/Inventory pages; dead enums/fields (`StationRole`, `PENDING_APPROVAL`, `CLOSED`, trip legs, invitations, maintenance history) |
| Data | three counterparty models (Customer, Client, Organization) with their own drifting balances; stored running balances never maintained (`Customer/Supplier.outstandingBalance`, `Organization.*Balance`) |
| Correctness | `GET /api/tenant/expenses` includes a removed `ticket` relation (likely 500) (`expenses/route.ts:89`); waybill route updates `litersReceived` but not revenue; waybill number collisions (random 3 digits) |
| Platform | subscriptions don't reactivate tenants; `set_trial` accepts end < start; demo form unreachable (`/demo` not public); landing page leaks tenant list and queries DB uncached on every hit; `/api/auth/workspaces` lists all tenants |
| Security misc | no security headers; `http://` links in emails; HTML injection in emails; login timing/enumeration; platform cookie on apex domain; plaintext session ids |
| Code health | `transport-details-manager.tsx` 1,563 lines (21 commits/6 months), `deliveries-details-manager.tsx` 1,337, `client-portal-dashboard.tsx` 1,235, `delivery-form.tsx` 1,072; fee maths duplicated in ~6 UI files; two response envelopes; recent commit history is mostly UI tweaks to business numbers, which means business rules live in the UI |

### 4.4 ⚪ Low
Naming debt (`parentdeliveryId`, `generateddeliveryId`); `SalesLogStatus` reused for payments; unused deps (`googleapis`, `@react-email/*` unused, `node-cron`, `date-fns-tz` unused, `shadcn` CLI in deps); unused `SESSION_SECRET`, `ReservedSlug` table, non-authoritative `Permission` table; README is boilerplate; App Store links `href="#"`; placeholder testimonials.

---

## 5. Strengths to keep

1. **The domain insight is real and differentiated**: depot→truck→waybill→tank→sale→cash linkage, LOCAL vs DEPOT shortage attribution, FIFO station-cash drawdown to fleet deliveries, attribution P&L (`lib/fleet/FLEET_PNL_ROLLOUT.md`).
2. **Sound primitives**: argon2id + password history; opaque revocable sessions; CSRF double-submit on ~96% of mutating routes; zod env validation; append-only `PriceControl`; `StockMovement` concept; `ActivityLog`.
3. **Mobile-first capture already exists** (Expo, offline replay with client IDs), so the field-first principle (`02` P4) has a foundation.
4. **Modern stack** (Next 16, React 19, Prisma 7, Tailwind 4) with no legacy framework debt.
5. **Copy-at-assignment roles** (AGENTS.md) are a deliberate, auditable choice. Keep them, and add a drift report (`10` §2.2).
6. **The tenant guard extension** is the right idea. It needs completing (all models, explicit context, RLS backstop), not replacing.

---

## 6. Activity and ownership signals (git)

- About 400 commits since 2026-06, mostly by one contributor; velocity dropped from Oct 2026.
- Hotspots by change count: `prisma/schema.prisma` (65), admin layouts, `stations/[id]/sales-logs/route.ts` (26), station-details-manager, `lib/auth/permissions.ts` (23), payment forms, `transport-details-manager.tsx` (21).
- Interpretation: **business rules are being settled through UI and route edits**, without a domain layer or tests. Each change risks regressions in money flows. The revamp must move rules into tested domain services (`08`) before adding features.
