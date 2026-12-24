# 01 — Executive Summary: OpsTrack Revamp v1

> **Date:** 2026-12-22 · **Scope:** full-codebase review and revamp plan (product, architecture, workflows, UX, AI, security, deployment). **No code was changed.**

---

## The verdict in five sentences

1. **The product idea is strong and differentiated.** OpsTrack already links **fleet haulage to station receipts and station cash back to deliveries** ("depot-to-nozzle"). No Nigerian competitor offers that chain of custody, which is the moat to build on.
2. **The implementation is not production-safe today.** Tenant isolation fails open (the whole fleet and inventory core sits outside the guard). There is a password-reset path to account takeover, an unauthenticated endpoint that rewrites deliveries across all tenants, cash segregation of duties is broken, and prices are taken from the client.
3. **Money and volume numbers cannot be fully trusted.** Balances are stored and drift, transporter fees have two meanings and five formulas, sales are dip-based so theft shows up as "cash shortage", and amounts are JS floats.
4. **Deployment is not ready for Dokploy.** Secrets are baked into the image, the schema is deployed with `db push`, crons never run, backups return empty files, and rate limiting is silently off on Dokploy Redis.
5. **The fix is not a rewrite.** It is a disciplined **modular-monolith revamp**: stabilise in ~3 weeks, lay foundations (ledger, state machines, worker, RBAC v2, design system) in ~2 months, rebuild the core workflows on top, then add AI and network features that competitors can't copy.

---

## 🔴 Fix-now list (Phase 0, before any new feature)

| # | Issue | Where |
|---|---|---|
| 1 | Password-reset OTP can be brute-forced: the rate-limit key includes the guessed code and there is no attempt counter (**account takeover, including super admin**) | `app/api/auth/reset-password/route.ts:37-39`, `lib/auth/password-reset-otp.ts:53-66` |
| 2 | `GET /api/tenant/fleet/deliveries/sync` has **no auth** and rewrites deliveries across **all tenants** | `app/api/tenant/fleet/deliveries/sync/route.ts` |
| 3 | Fleet/inventory models are **outside the tenant guard**. `availability` lists every tenant's trucks and drivers; `transactions` POST writes to another tenant's delivery | `lib/db/scoped-models.ts`, `fleet/availability/route.ts`, `fleet/transactions/route.ts` |
| 4 | Unknown hosts resolve to **platform** context, so queries run **unfiltered** (and the Dockerfile's `APP_DOMAIN=localhost` default makes that the norm) | `lib/auth/context.ts:21-29`, `Dockerfile` |
| 5 | Cash SoD is broken: the grant that submits sales also approves payments; expense approval and sales submission have **no permission key**; any mobile permission dispenses on credit | `lib/auth/permissions.ts:116-151`, station expense/sales routes |
| 6 | Prices come from the request body (sales, session open, client dispense; ₦750 fallback) | `sales-logs/route.ts:234`, `dipping-sessions/route.ts:140-147`, `clients/dispense/route.ts` |
| 7 | Cron auth accepts `Bearer undefined`; `passwordHash` returned by the platform users API; users can grant themselves every permission | `platform/cron/*`, `api/platform/users/route.ts`, permissions routes |
| 8 | Paystack webhook can double-credit; "Settle Debt" adds to the deposit instead of reducing debt | `webhooks/paystack/route.ts`, `client-portal-dashboard.tsx:575-584` |

Full list with fixes: `10` §0 (SEC-001..011). Estimated effort: **4–6 engineering days**, each item with a regression test.

---

## The revamp in one picture

```mermaid
flowchart LR
  P0["Phase 0 · Jan 2027<br/>Stabilise & secure<br/>hotfixes · Dokploy baseline · CI · backups"] --> P1["Phase 1 · Feb–Mar<br/>Foundations<br/>defineRoute · ledger · state machines · worker/outbox · RBAC v2 + MFA · design system · workspace shell"]
  P1 --> P2["Phase 2 · Mar–Jul<br/>Core workflows<br/>Station Day · receipts 3-way match · pricing · dispatch/trips/settlement · client QR dispense · billing · month-end"]
  P2 --> P3["Phase 3 · May–Sep<br/>AI & channels<br/>snap-to-fill OCR · Morning Brief · Ask OpsTrack · WhatsApp · bank recon · forecasting"]
  P3 --> P4["Phase 4 · Q4 2027+<br/>Network bets<br/>transporter portal · chain-of-custody · NRS e-invoice · MCP/API · benchmarks · credit"]
```

## Top 10 moves (highest leverage)

1. **Close the security holes** (above) and make tenancy **three walls deep**: explicit context, composite tenant FKs, Postgres RLS (`10`).
2. **Ship to Dokploy properly**: multi-stage image, Traefik v3 wildcard TLS, `migrate deploy`, worker service, Dokploy backups with restore drills, observability feeding the shared alerting service (`15`).
3. **Introduce the Station Day.** One open → close → review → lock cycle per station per day, with **meter + dip + book** reconciliation and per-attendant short/over. It replaces per-payment approvals (`06` L3, `07` W1).
4. **Make money double-entry.** A ledger with posting rules, period locks and reversals instead of edits or deletes. Balances are derived, never stored (`09`).
5. **One formula per business rule, in tested domain services:** a settlement service for transporters, PriceService for prices, a variance engine for stock (`08`).
6. **Never block operations on back-office review.** Trucks discharge during open sessions and the next day opens while yesterday awaits approval (`07`).
7. **Client fuel authorisation with rotating QR/PIN**, server prices, layered limits and one-tap approvals on WhatsApp. This gives fuel-card-grade control without cards or hardware (`13` C1).
8. **One workspace and an exceptions-first UX.** Role "Today" inboxes, a reconciliation board, a dispatch board, field-grade mobile design and WCAG 2.2 AA (`11`).
9. **AI where it saves hours, with humans confirming money and stock** (`12`):
   - snap-to-fill OCR for POS slips, transfers, waybills and teller slips;
   - a 7am Morning Brief on WhatsApp and email;
   - Ask OpsTrack, a read-only copilot with citations;
   - an Exception Explainer;
   - a risk radar;
   - forecasting.
10. **Agent-assisted delivery.** Ten in-house Claude skills encode OpsTrack rules (tenancy, RBAC, money, API routes, UI, migrations, Dokploy), alongside vetted official plugins and MCP servers (`17`).

## North-star outcomes (targets from `02`)

| Metric | Target |
|---|---|
| Reconciled-litre rate (litres accounted depot → nozzle) | ≥ 98% |
| Reconciled-naira rate (sales matched to bank/POS/cash custody) | ≥ 97% |
| Time-to-know (event → owner aware of an exception) | < 15 min |
| Station day submitted after close | < 30 min |
| Reviewer time per station-day | < 5 min |
| Cross-tenant incidents | 0 |

## Decisions needed from the owner (top 6; full list in `20`)

1. **Q-04 / ADR-DM-03:** should internal-station deliveries be transfers at landed cost (recommended) or sales?
2. **Payments (decided: Yusr).** Remaining: bring-your-own Yusr per tenant for client collections (D-05) and when to remove Paystack (D-06), in `24`.
3. **Q-01 / ADR-ARCH-02:** access to the Expo app repo, and approval to move to a monorepo.
4. **Q-07:** exact shared services and limits on Dokploy (Postgres, Redis eviction policy, notification API, alerting, S3, observability).
5. **ADR-AI-01/02:** AI model and cost policy; appetite for Managed Agents vs self-hosted agents (NDPA cross-border).
6. **Q-11:** pilot tenants for the Phase 2 dual-run.

## Added 2026-12-22 (second request)
- **Dedicated subdomains** (`app.`, `admin.`, `api.`, `{tenant}.`, `status.`) and a **Platform Console** for tenants, billing, communications, support and operations: `22`.
- **Fully self-serve tenant lifecycle**, payments included, on **Yusr**: `23`.
- **What already runs on the shared Dokploy VPS** and how OpsTrack reuses it: `21`.
- **Build log + decisions waiting for the owner:** `24`.

## How to read the plan
Start with `00-README.md` (index and conventions). Then read `03` (audit) → `10` (security) → `15` (deployment) for Phase 0, and `05`–`09` for the redesign, with `18`/`19` for planning.
