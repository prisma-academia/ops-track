# 18 — Roadmap & Phases

> **Status:** Draft v1 (dated from 2026-12-22) · **Depends on:** everything in `todov1/` · **Feeds:** `19` backlog, sprint planning
>
> **Team assumption:** 3–4 full-stack engineers, 1 product designer, 1 product owner/PM, part-time QA, with Claude Code agents and in-house skills (`17`) doing a large share of the implementation and review. With 2 engineers, multiply durations by ~1.7. Dates are **targets**, not commitments. Re-plan at each phase gate.
>
> **Sequencing rule:** stabilise → build foundations → rebuild core workflows on the foundations → add AI and channels → network bets. AI never ships on top of untrusted data.

```mermaid
gantt
  title OpsTrack revamp (target dates)
  dateFormat  YYYY-MM-DD
  axisFormat  %b %Y
  section Phase 0 · Stabilise & secure
  Security hotfixes SEC-001..011          :crit, p0a, 2027-01-04, 14d
  Dokploy prod baseline + CI + backups    :crit, p0b, 2027-01-04, 21d
  Tenant guard completion + isolation tests:crit, p0c, 2027-01-11, 14d
  Mobile contract tests (pin current API) :p0d, 2027-01-11, 10d
  section Phase 1 · Foundations
  defineRoute, repositories, errors, envelope :p1a, 2027-01-25, 21d
  Worker + outbox + schedulers + notifications:p1b, 2027-01-25, 28d
  Ledger core + money/time primitives + periods:p1c, 2027-02-08, 35d
  Identity v2 (RBAC v2, SoD, MFA, devices)    :p1d, 2027-02-08, 28d
  Entitlements + tenant lifecycle             :p1e, 2027-02-22, 21d
  Design system v1 + workspace shell + IA     :p1f, 2027-02-01, 42d
  RLS pilot + composite FKs                   :p1g, 2027-03-08, 21d
  section Phase 2 · Core workflows
  Station Day + tenders + variance (dual-run) :p2a, 2027-03-22, 56d
  Receipts three-way match + pricing service  :p2b, 2027-04-05, 42d
  Fleet: dispatch, trips, settlement          :p2c, 2027-04-05, 56d
  Client accounts, fuel authorisation, billing:p2d, 2027-04-26, 49d
  Exceptions inbox + Command Center v1        :p2e, 2027-05-03, 35d
  Data migration + legacy retirement          :p2f, 2027-05-17, 42d
  section Phase 3 · AI & channels
  AI gateway, evals, snap-to-fill OCR         :p3a, 2027-05-03, 35d
  Morning Brief + Exception Explainer         :p3b, 2027-06-07, 28d
  Ask OpsTrack copilot (read-only tools)      :p3c, 2027-06-21, 42d
  WhatsApp channel (brief, client, driver)    :p3d, 2027-06-21, 42d
  Bank statement reconciliation + DVA         :p3e, 2027-07-05, 42d
  Forecasting + risk radar                    :p3f, 2027-07-19, 35d
  section Phase 4 · Network & platform bets
  Transporter & partner portals               :p4a, 2027-09-01, 56d
  NRS e-invoicing adapter                     :p4b, 2027-09-15, 35d
  MCP server + public API + webhooks          :p4c, 2027-10-01, 42d
  Benchmarks, credit scoring discovery, ATG   :p4d, 2027-10-15, 60d
```

---

## Phase 0: Stabilise & secure (≈ 3 weeks, Jan 2027)

**Goal:** no known critical vulnerabilities; safe, repeatable production deploys on Dokploy; a test and CI safety net.

| Track | Scope | Files |
|---|---|---|
| Security hotfixes | SEC-001 reset OTP brute force · SEC-002 delete `deliveries/sync` · SEC-003 scope all tenant models + remove/lock orphan fleet routes · SEC-004 cron auth · SEC-005 secret leakage · SEC-006 privilege escalation · SEC-007 station SoD + missing permission keys · SEC-008 server-side prices · SEC-009 webhook/balance races + settle-debt bug · SEC-010 Dockerfile secrets · SEC-011 fail-closed host resolution | `10` §0 |
| Deployment | Multi-stage image, `.dockerignore`, standalone, health live/ready, Traefik v3 wildcard + DNS-01, shared PG roles + DB, Redis ACL, migration baseline + `migrate deploy`, Dokploy backups + first restore drill, GlitchTip + uptime + log shipping | `15` |
| Quality | Vitest + Testcontainers harness, tenant-isolation suite, scoped-models schema test, CI workflow (lint, typecheck, test, build, migrate-diff gate, secret/dependency scan), mobile API contract tests | `16` QA-001..004, QA-009, QA-012, QA-013 |
| Quick correctness | Fix `GET /api/tenant/expenses` include bug; tenant defaults NGN/Africa/Lagos; remove landing tenant-list leak; make `/demo` reachable; remove `/api/platform/backup` | `03` |
| Dev workflow | Skill intake policy, project `.mcp.json`, AGENTS.md rewrite, hookify guardrails (block `db push`, protect auth files) | `17` DX-001..004, DX-015, DX-016 |

**Exit criteria (gate G0):**
- [ ] All `SEC-001..011` merged with regression tests; external quick pen-test of auth + tenancy passes.
- [ ] Isolation suite green: every tenant model covered; cross-tenant attempts return 404/403.
- [ ] Production runs on the new image with ≥ 2 replicas, zero-downtime deploy demonstrated, rollback demonstrated.
- [ ] Backup restore drill completed and timed (RTO recorded).
- [ ] CI required on `main`; no direct pushes.

---

## Phase 1: Foundations (≈ 8–10 weeks, Feb–Mar 2027)

**Goal:** the architecture that makes correctness the default (`08`, `09`), plus the new shell and design system.

| Track | Scope |
|---|---|
| Application layer | `defineRoute`/`defineAction`, one envelope + typed errors, idempotency store, scope resolver, repositories, lint boundaries |
| Async | Worker service, outbox + relay, BullMQ schedulers (trials, subscriptions, retention, expiries), notification pipeline v2 (queue, retries, receipts, preferences), webhook ingestion store |
| Money & time | `Money`/`Quantity`/`BusinessDate` primitives, ledger tables + CoA seed + posting engine + period locks, widened decimals |
| Identity | RBAC v2 catalogue + SoD + approval limits, MFA (TOTP), hashed sessions + devices + kiosk PIN, offboarding, platform-user management |
| Tenancy | Entitlements service + tenant lifecycle machine, composite tenant FKs (new tables), **RLS pilot** on 3 new contexts |
| UX | Design tokens (brand, semantic, field theme), DS components (DataTable v2, Field, Money/Litres inputs, StatusBadge, EmptyState, EvidenceViewer), workspace shell + lenses + scope chip + role homes skeleton, `lib/format`, API client hardening |
| Research | Contextual inquiry at stations/fleet desks (`11` §9) |
| AI groundwork | AI gateway skeleton, metering, tenant AI settings + kill switch, DPIA (`12` AI-001..005) |

**Exit criteria (gate G1):**
- [ ] New code paths use `defineRoute`, services and repositories (lint-enforced); no new route imports `prisma` directly.
- [ ] Ledger posting engine passes property tests (balanced, idempotent, reversible); trial balance invariant job running.
- [ ] Worker processes notifications with retries; crons removed; trials/subscriptions enforced automatically.
- [ ] MFA enforced for owners/finance/platform; SoD rules enforced in tests.
- [ ] Shell + DS v1 live behind a flag for internal users; axe clean on the shell.

---

## Phase 2: Core workflows rebuilt (≈ 12–16 weeks, Mar–Jul 2027)

**Goal:** the north-star workflows run on the new foundations, dual-run against legacy, then the legacy paths are retired.

| Track | Scope | Key stories |
|---|---|---|
| Station | StationDay, TankSession, NozzleShift, Tender, variance, exceptions, reconciliation board, bulk verify, reopen/lock; Station App (Expo) updates via `/api/v1` sync protocol; kiosk mode | US-3.*, US-4.1, US-4.4, US-2.3 |
| Inventory & receipts | Stock ledger + book stock, receipt three-way match with tolerances & attribution snapshot, discharge during open sessions, transfers | US-5.1–5.4, US-5.6 |
| Pricing | PriceService (maker-checker, schedule, segments) | US-6.1–6.2 |
| Fleet | Master data (depots, locations, lanes, rate cards, documents), derived order status, dispatch board, trip states with timestamps, incidents, settlement service + statements + transporter balances | US-8.*, US-9.5, US-10.1, US-10.2, US-10.4 |
| Commercial | Party consolidation, client accounts + KYC, fuel authorisation (QR/PIN), limits, approvals, billing cycle invoices, payments allocation, credit hold | US-11.1–11.3, US-11.6, US-12.1, US-12.2, US-12.5 |
| Finance | Month-end close, P&L by station/order/consolidated with internal transfers at landed cost, expense approval chain | US-13.1–13.3, WG-14 |
| Command | Exceptions inbox with SLA/escalation, Command Center v1 on read models | US-7.1, US-14.1 |
| Migration | Data migrations (`09` §8): parties, opening balances, transporter recompute report, free-text → master data; dual-run diff reports; retire legacy routes/tables | — |
| Platform | Impersonation (audited), tenant health v1, onboarding wizard + Excel import | US-1.4, US-17.1–17.2 |
| Localisation | String extraction on all new screens; `pcm` + `ha` catalogues for Station App | `11` §8 |

**Exit criteria (gate G2):**
- [ ] Pilot tenant(s) on the new Station Day for ≥ 4 weeks with diff reports explained; reconciled-litre rate measured.
- [ ] Transporter balances signed off by the pilot tenant's finance after recompute.
- [ ] No money mutation outside services (static check + audit of routes).
- [ ] Legacy dip/sales routes retired for migrated tenants; mobile app on `/api/v1`.
- [ ] Load test "day-close burst" passes SLOs (`14` §6).

---

## Phase 3: AI & channels (≈ 12 weeks, overlapping, May–Sep 2027)

**Goal:** AI that saves hours daily, delivered where users already are (WhatsApp, email, the app).

| Wave (`12`) | Scope |
|---|---|
| AI-1 | Snap-to-fill OCR (POS, transfers, teller slips, waybills, loading tickets) + duplicate detection; Morning Brief (in-app + email) via Batch API |
| AI-2 | Ask OpsTrack copilot (read-only semantic tools, citations to records), Exception Explainer, Day Close Assistant, Incident Reporter, Help/SOP assistant |
| AI-3 | WhatsApp channel (brief delivery, client assistant, driver check-ins), forecasting (days of cover, reorder), risk radar, approval copilot |
| Channels & finance | WhatsApp BSP integration, SMS provider, bank-statement reconciliation v1, Paystack subaccounts + DVA (after ADR-PAY-01), client portal v2, driver PWA, trip advances |

**Exit criteria (gate G3):**
- [ ] OCR field accuracy ≥ 95% on the labelled set; duplicate-receipt detection live.
- [ ] Copilot grounding eval ≥ 95%; red-team suite shows 0 cross-tenant leaks.
- [ ] Morning Brief delivered by 07:15 WAT to ≥ 99% of subscribed tenants; open rate tracked.
- [ ] AI cost per tenant within plan caps; kill switch tested.

---

## Phase 4: Network & platform bets (Q4 2027 →)

Transporter/partner portals (F3, C4) · chain-of-custody view (F1) · NRS e-invoicing (B2) · MCP server + public API + outbound webhooks (B5) · benchmarking network (B6) · credit-scoring discovery with legal review (C5) · ATG/forecourt integrations via partners (S6) · board pack agent (AX-7) · AI setup assistant (US-17.3).

**Gate G4 per bet:** success metric defined, DPIA done where needed, kill criteria agreed.

---

## Milestones & demos

| Date (target) | Milestone | Demo |
|---|---|---|
| 2027-01-25 | **G0**: secure & deployable | Pen-test results; zero-downtime deploy; restore drill |
| 2027-03-22 | **G1**: foundations | Ledger trial balance; worker dashboards; new shell with role homes |
| 2027-05-31 | Station Day pilot live | Day close in < 30 min at a pilot station; reviewer bulk-verify |
| 2027-07-15 | **G2**: core workflows | Dispatch → trip → receipt → settlement end-to-end; client QR dispense; month-end close |
| 2027-08-31 | **G3**: AI & channels | Morning Brief on WhatsApp; snap-to-fill; Ask OpsTrack |
| 2027-Q4 | Phase 4 bets | Transporter portal; MCP connector |

## Ways of working
- **Two-week sprints**, phase gates reviewed with the owner; a demo every sprint.
- **Trunk-based** with feature flags per tenant; dual-run for money/volume replacements.
- **Agent-assisted delivery** (`17`): each epic starts with `feature-dev`/`code-modernization` planning, uses in-house skills (`opstrack-*`), and ends with `/code-review` + `/security-review` + the isolation suite.
- **Definition of done** in `16`; ADRs for every architectural decision (`20`).
