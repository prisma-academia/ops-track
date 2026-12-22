# 04 — Gap Analysis: Architecture · Workflow · Features · Non-functional

> **Status:** Draft v1 · **Depends on:** `02` vision/principles, `03` audit · **Feeds:** `08`, `09`, `13`, `18`, `19`
>
> Each gap is stated as **current → target**, with its impact, the principle it violates (`02` P1–P12), and where it is resolved. Priority: **P0** must-fix before scale · **P1** revamp core · **P2** differentiation · **P3** later.

---

## 1. Architectural gaps

| ID | Gap (current → target) | Impact | Principle | Pri | Resolved in |
|---|---|---|---|:-:|---|
| AG-01 | **Fail-open, partial tenant guard** → three walls: explicit context via `defineRoute`, composite tenant FKs, Postgres RLS | Cross-tenant leaks (verified) | P6 | P0 | `10` §2.3, `08` §4 |
| AG-02 | **Business rules in route handlers and React components** (fee maths duplicated in ~6 UI files) → domain modules (`lib/domain/<context>`) with services, state machines, repositories; routes and components become thin | Every UI tweak risks money bugs; untestable | P10 | P1 | `08` §3 |
| AG-03 | **No state machines** → declarative transition tables per aggregate, with guards, effects and events | Illegal transitions, duplicate postings | P1, P2 | P1 | `06`, `08` §5 |
| AG-04 | **Single-entry `Transaction` table with nullable links + stored running balances** → double-entry ledger (journals, lines, accounts), balances derived/materialised | Drifting balances, unreconcilable P&L | P2, P8 | P1 | `09` §3 |
| AG-05 | **Float money** (`Number()`, `toFixed`) → `Decimal`/integer kobo end to end, with money schemas | Rounding errors at scale | P2 | P1 | `09` §4 |
| AG-06 | **No background processing** (sync notifications, inline webhooks, unscheduled crons) → BullMQ worker + transactional outbox + job schedulers | Timeouts, lost sends, trials never expire | P10 | P0/P1 | `08` §6, `15` §8 |
| AG-07 | **No idempotency** (except partial mobile `clientId`) → `Idempotency-Key` header on all mutating commands; unique business keys (payment reference, webhook event id) | Double posts, replay failures | P2, P4 | P1 | `08` §7 |
| AG-08 | **No API contract** (two envelopes, raw responses, P2002→500) → `defineRoute` factory: zod in/out, one envelope, typed errors, requestId; `/api/v1` for mobile/partners with OpenAPI | Mobile breakage, poor DX | P10 | P1 | `08` §7 |
| AG-09 | **`db push` + drifted migrations** → baseline + `migrate deploy` + expand/contract + CI drift gate | Data loss risk, no rollback | P10 | P0 | `15` §7, `09` §8 |
| AG-10 | **No caching; 3–4 duplicate tenant lookups per render; two pg pools** → request-scoped memo + Redis cache for tenant/entitlements/permissions; one pool per process | Load on shared PG | P10 | P1 | `14` |
| AG-11 | **Unbounded queries & in-memory reports** → cursor pagination everywhere; read models / snapshots (order P&L, station day summary, daily KPIs) refreshed by events | Pages slow down as data grows | P10 | P1 | `14` §3, `09` §6 |
| AG-12 | **Public object storage + two providers** → one S3-compatible store; private evidence bucket, presigned access, keys not URLs | Receipts/IDs publicly readable | P6, P12 | P0/P1 | `10` SEC-024 |
| AG-13 | **No observability** → pino context + redaction, error tracking, OTel traces/metrics, health split, alert routing | Blind in production | P10 | P0/P1 | `15` §14, `14` |
| AG-14 | **No time model** (UTC everywhere) → tenant/station timezone, explicit business date (`StationDay.businessDate`), period locks | Wrong-day records, back-dating | P2 | P1 | `09` §5 |
| AG-15 | **Mobile app outside repo, implicit contract** → versioned `/api/v1` + generated client SDK + contract tests; decide monorepo (ADR-ARCH-02) | Silent breakage of field capture | P4 | P1 | `08` §8, `20` |
| AG-16 | **Two permission worlds (web/mobile equivalences)** → one catalogue, scopes, SoD rules, approval limits | Privilege confusion | P3, P6 | P0/P1 | `10` §2.2 |
| AG-17 | **No eventing for AI/analytics** → domain events in the outbox feed AI briefs, anomaly detection, read models, webhooks | AI has nothing reliable to reason over | P7, P8 | P1 | `08` §6, `12` |
| AG-18 | **UI architecture: giant client components** (up to 1,563 lines), three icon libs, two map libs, radix + base-ui → server-first pages, feature folders, design-system primitives, one icon set | Slow, inconsistent, hard to change | P10, P11 | P1 | `11` |

---

## 2. Workflow gaps (operational reality vs app)

| ID | Workflow | Current | Target | Pri | Detail |
|---|---|---|---|:-:|---|
| WG-01 | **Station day close** | No day/shift; sessions per tank; payments reviewed one by one; nothing locks | `StationDay` open→close→submit→review→approve→lock, one reconciliation board, bulk verify | P1 | `06` L3, `07` W1 |
| WG-02 | **Meter vs dip reconciliation** | Dip-only; meter code orphaned | Totaliser readings per nozzle at open/close; book vs dip vs meter variance with per-tank % tolerance | P1 | `07` W1 |
| WG-03 | **Cash handling** | No CASH tender; shortfalls → "debt" child sales | CASH tender, cash-in-hand, safe drops, lodgement with teller/slip, staff receivables for shortages | P1 | `07` W2 |
| WG-04 | **POS/transfer verification** | Manual per-payment approve with a receipt image | OCR-prefilled evidence, bank/POS feed auto-match, duplicate-receipt detection, exceptions only | P1/P2 | `07` W1, `12` AU-1 |
| WG-05 | **Product receipt** | Discharge blocked by open sessions/unapproved sales (demurrage); "quick complete" skips stock | Discharge during an open session; three-way match; tolerance; attribution snapshot | P1 | `06` L6, `07` W3 |
| WG-06 | **Price change** | 4 write paths, no approval, back-dating, mid-session change disabled | Single `PriceService`, maker-checker, scheduled effective time, automatic split of open sessions | P1 | `06` L16, `07` W4 |
| WG-07 | **Variance handling** | Ticket resolves without stock posting | Exception with typed resolution → stock/ledger posting; SLA, escalation | P1 | `06` L13 |
| WG-08 | **B2B credit dispense** | Plate-substring lookup, no driver auth, client price, limits unenforced | QR/PIN/OTP authorisation, server price, layered limits, approval for over-threshold, instant WhatsApp receipt | P1 | `07` W5 |
| WG-09 | **Client billing** | Invoices never created; "settle debt" bug | Billing-cycle invoices, statements, dunning, allocations, DVA auto-matching | P1 | `06` L15, `07` W6 |
| WG-10 | **Procurement → dispatch** | Manual order status; "Mark Assigned" hides the order; free-text depots/destinations | Derived status; dispatch board; capacity/double-booking/doc-validity checks; master data for depots, routes, destinations | P1 | `06` L7–L8, `07` W7 |
| WG-11 | **Trip execution** | No timestamps, no driver involvement, no POD | Driver app/WhatsApp: check-ins, loading ticket, seals, photos, geofenced arrival, POD | P2 | `07` W7, `13` D1 |
| WG-12 | **Trip settlement** | Fee fields with two meanings, 5 deduction formulas | Settlement step freezes gross/deductions/net; statement per transporter; debit balance tracked | P1 | `06` L8/L10, `07` W8 |
| WG-13 | **Internal transfer** | Internal-org deliveries booked as sales | Transfer at landed cost (ADR-DM-03) | P1 | `09` §3.4 |
| WG-14 | **Expense approval** | Any-direction status, self-approve, unguarded route, direct EXPENSE bypass | Thresholded approval chain, SoD, payment step, owner drawings separated | P0/P1 | `06` L11 |
| WG-15 | **Month-end** | None | Period soft-close → checklist (days approved, trips settled, bank reconciled) → close/lock → statements and P&L pack | P1 | `06` L17, `07` W9 |
| WG-16 | **Onboarding** | Manual setup screens; no import | Guided setup wizard + CSV/Excel import + AI "describe your business" setup draft | P2 | `07` W10, `12` AP-3 |
| WG-17 | **Tenant lifecycle** | Trials never expire; payment doesn't reactivate | Entitlements state machine driven by worker + Paystack subscription | P1 | `06` L1 |
| WG-18 | **Staff offboarding** | None; push tokens linger | Offboard flow: revoke sessions/devices, reassign approvals | P1 | `06` L2 |
| WG-19 | **Compliance tasks** | None | Calibration/litre-test logs, document expiries, NMDPRA pack, NRS e-invoice | P2 | `13`, `10` §5 |
| WG-20 | **Exception-first management** | Executives browse tables | Command Center: exceptions inbox, approvals queue, AI daily brief, drill-down | P1/P2 | `11`, `12` AX-1/AX-2 |

---

## 3. Feature gaps (by persona; personas from `02`)

| Persona | Missing capability | Pri | Bet / file |
|---|---|:-:|---|
| **EX-1 Owner/CEO** | Portfolio Command Center (litres, naira, margin, variance, cash position, receivables at risk) · daily AI brief on WhatsApp/email · ask-anything copilot with citations · approvals on mobile · cash-flow forecast | P1/P2 | `11`, `12` AX-1..AX-5 |
| **EX-2 Finance/Accountant** | Ledger, trial balance, statements, AR/AP ageing, bank reconciliation (statement import + matching), period close, VAT/WHT, export to accounting tools | P1 | `09`, `13` B4 |
| **EX-3 Ops manager (multi-station)** | Exceptions inbox with SLA, station league table, attendant scorecards, reorder forecast (replaces mock Inventory page) | P1/P2 | `12` AX-6/AX-7 |
| **ST-1 Station manager** | Station Day board, meter readings, cash/lodgement, receipt three-way match, maintenance/calibration log, staff roster & nozzle assignment, shift handover | P1 | `07` W1–W3 |
| **ST-2 Cashier/supervisor** | Tender capture with OCR, bulk verify, cash-up, safe drops, short/over explanation | P1 | `07` W1–W2 |
| **ST-3 Attendant** | Nozzle check-in/out with meter photo, PIN login on a shared device, B2B dispense by QR, voice notes in local languages | P1/P2 | `13` S2/S3 |
| **FL-1 Logistics / Dispatch Manager** | Dispatch board, truck availability/capacity, doc-expiry blocks, one-click dispatch with suggestions, live trip tracker, demurrage clock, lane analytics | P1/P2 | `07` W7, `13` F2, `12` AU-7 |
| **FL-2 Procurement Officer** | Supplier price history, depot stock (bought not lifted), stock in transit, order amendments with approval, supplier shortage credits, margin quote helper | P1/P2 | `07` W7, `12` AX-5 |
| **FL-3 Driver** | WhatsApp or lightweight PWA: trip card, check-ins, photos, seals, POD signature, advances, incident report, offline | P2 | `13` D1 |
| **FL-4 Transporter (partner)** | Portal: accept jobs, upload docs, see trips, settlements, statements, disputes | P2 | `13` F3 |
| **CL-1 Client fleet manager** | Multi-user account, approvals, per-vehicle/driver limits, statements & invoices, consumption analytics (L/km), low-balance alerts, DVA funding, receipts per fill | P1/P2 | `13` C1–C3 |
| **CL-2 Client driver** | Rotating QR / PIN, fill receipt on WhatsApp | P1 | `13` C1 |
| **CL-3 Wholesale customer / partner station** | Delivery notifications with ETA, POD confirmation/dispute, invoices & statements, online payment (DVA) | P2 | `13` C4 |
| **PA-1 Platform admin** | Tenant health & usage, MRR/churn, impersonation (audited), feature flags, entitlements, announcement banners, lead → tenant conversion, security anomaly digest | P1/P2 | `12` AP-1..AP-3 |

---

## 4. Non-functional gaps

| Area | Current | Target (measurable) | File |
|---|---|---|---|
| Availability | Single container, no healthcheck | 99.9% monthly for web; ≥2 replicas; zero-downtime deploys | `15` |
| Performance | Unbounded queries; dynamic everything | p95 < 300 ms for list APIs, < 800 ms for dashboards (cached read models); LCP < 2.5 s on 3G-Fast mid-range Android for Station App | `14` |
| Scalability | Single tenant-heavy queries | 500 tenants × 20 stations × 3 years data without re-architecture; partitioned large tables | `14` §4 |
| Security | Many critical gaps | OWASP ASVS L2 for web + API; external pen test before GA | `10` |
| Privacy | None | NDPA/GAID compliance programme; retention jobs; DSAR tooling | `10` §3–4 |
| Accessibility | Low | WCAG 2.2 AA on all new screens; automated axe in CI; manual audit per phase | `11` |
| Localisation | ~1% | en + pcm (Nigerian Pidgin) + ha first; yo/ig next; per-user locale; ₦ formatting; Africa/Lagos | `11` §8 |
| Offline | Mobile only (implicit) | Station App PWA/Expo offline for capture flows with conflict-safe replay; documented sync protocol | `08` §8 |
| Testability | 17 unit cases | ≥80% domain-service coverage; invariant property tests; tenant-isolation suite; e2e smoke on every deploy | `16` |
| Recoverability | Broken backups | RPO 24h → 15 min (PITR), RTO 2h, quarterly drills | `15` §12 |
| Cost | n/a | AI cost per tenant tracked and capped; infra cost per tenant visible to the platform | `12`, `14` |

---

## 5. Gap heat-map (where the effort goes)

```mermaid
quadrantChart
  title Gap priority (impact vs effort)
  x-axis Low effort --> High effort
  y-axis Low impact --> High impact
  quadrant-1 Plan carefully
  quadrant-2 Do first
  quadrant-3 Fill-ins
  quadrant-4 Avoid / defer
  "Tenant guard + hotfixes": [0.25, 0.95]
  "SoD + price server-side": [0.3, 0.9]
  "Dokploy prod baseline": [0.35, 0.85]
  "Worker + outbox": [0.45, 0.75]
  "Station Day + book inventory": [0.65, 0.9]
  "Double-entry ledger": [0.75, 0.88]
  "Trip settlement": [0.5, 0.8]
  "Client QR/PIN dispense": [0.45, 0.7]
  "AI receipt OCR": [0.35, 0.72]
  "AI daily brief": [0.3, 0.65]
  "Copilot (ask)": [0.55, 0.6]
  "Driver WhatsApp/POD": [0.6, 0.7]
  "Transporter portal": [0.6, 0.5]
  "Bank feed reconciliation": [0.7, 0.75]
  "NRS e-invoicing": [0.55, 0.45]
  "Full i18n (ha/yo/ig/pcm)": [0.6, 0.4]
  "ATG/IoT integration": [0.85, 0.55]
```
