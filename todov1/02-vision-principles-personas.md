# 02 — Product Vision, Core Principles & Personas

> **Status:** Draft v1 · **Owner:** Product · **Depends on:** nothing · **Feeds:** every other file
>
> This is the "constitution" of OpsTrack. Every later decision in `todov1/` should trace back to a principle here.
> When a feature conflicts with a principle, the principle wins or the principle gets amended explicitly (ADR in `20-risks-decisions-open-questions.md`).

---

## 1. One-line vision

> **OpsTrack is the operating system for Nigerian downstream fuel businesses: every litre traced from depot to nozzle, every naira traced from pump to bank, with an AI co-pilot that tells owners what changed, why, and what to do next.**

### Positioning: why this can be disruptive

| Player type (2026 market) | Examples | What they own | What they miss |
|---|---|---|---|
| Forecourt automation / ATG + cloud | Fuelmetrics **Epump**, Smartflow **Smarteye**, Energy360 **E360 Station Manager**, Petrosoft **SmartPump** | Pump/tank telemetry, station dashboards | Upstream haulage: procurement, trucks, in-transit loss, transporter settlement |
| Payments-in-forecourt | Interswitch Digital Forecourt Suite | Payment rails | Operations, stock, losses, fleet |
| Fuel cards / fleet spend | Tango, Fillup, NR Fuel | Corporate fuel spend | The station's own books and the supply chain behind them |
| Generic ERPs / spreadsheets | Excel, QuickBooks, Sage, Zoho | Accounting | Litres, dips, waybills, meter readings, field reality |

**OpsTrack's wedge is the one nobody else holds:** it already models *both* sides of the business: the **Fleet** chain (Order → Transport → Delivery → Settlement) and the **Station** chain (Waybill receipt → Tank → Dipping session → Sale → Payment → Bank). The disruptive move is to **connect them into one continuous, reconciled ledger of litres and naira** and put an AI layer on top that executives can talk to (in-app and WhatsApp).

Hardware-agnostic: we **integrate** with ATGs, pump controllers, POS terminals and bank feeds; we don't sell hardware. This keeps us complementary to Epump/Smarteye-type players and lets us become the system of record above them.

---

## 2. North-star and guardrail metrics

| Type | Metric | Definition | Target (12 months) |
|---|---|---|---|
| **North star** | **Reconciled-litre rate** | % of litres received in a period that are fully explained (sold + in tank + recorded loss with cause) within 24h | ≥ 98% |
| North star (money) | **Reconciled-naira rate** | % of sales value matched to a verified payment/bank entry within 48h | ≥ 97% |
| Executive value | **Time-to-know** | Median minutes from an exception (variance, shortage, unapproved sale) to the owner/manager being notified | < 15 min |
| Loss | **Unexplained loss** | Litres and ₦ lost per 10,000 L handled with no attributed cause | ↓ 50% vs. tenant baseline in 6 months |
| Adoption | **Daily close compliance** | % of station-days closed and approved by D+1 09:00 | ≥ 90% |
| Field UX | **Median task time** | Time to record a closing dip + sale for one tank on a phone | < 60 s |
| Reliability | **SLO** | Availability of tenant app (monthly) | 99.5% (P1), 99.9% (P2) |
| AI | **AI trust rate** | % of AI answers rated helpful and grounded (no ungrounded figures) | ≥ 85% helpful, 0 known fabricated numbers |

---

## 3. Core principles (the OpsTrack constitution)

### P1 — Every litre is accounted for (volume conservation)
For every tank, truck and trip: `opening + received − dispensed − returned − recorded_loss = closing ± tolerance`.
Any imbalance outside tolerance becomes an **exception object** with an owner, an SLA and an audit trail, never a silent number.

### P2 — Every naira is reconciled (money is double-entry and append-only)
Money is never stored as a hand-maintained balance column. Balances are **derived** from an immutable, double-entry ledger.
Corrections are **reversals + new entries**, never edits. (Today, balances such as `outstandingBalance`, `depositBalance`, `paymentPaid`, `netTransportFeePaid` are mutable columns; see `09-data-model-ledger-revamp.md`.)

### P3 — Trust by design: evidence, maker-checker, immutable audit
- Anything that moves stock or money has a **maker** and (above policy thresholds) a **checker**; the same person cannot be both (segregation of duties).
- Field facts carry **evidence**: photo, timestamp, GPS, device, user.
- Audit is **automatic** (before/after diff) on every mutation, not a best-effort call in some routes.

### P4 — Field-first, phone-first, network-last
Station attendants, managers and drivers work on mid-range Android phones, in sunlight, with intermittent 3G/4G, often in Hausa/Yoruba/Igbo/Pidgin.
Critical field tasks (dip, meter reading, product receipt, POD) must work **offline-first** with background sync and idempotent submission. Touch targets ≥ 44px, high contrast, minimal typing (steppers, camera, voice).

### P5 — Exceptions, not data entry
The system computes; humans confirm exceptions. Default screens show **what needs attention** (variance, unapproved, overdue, expiring), not tables of everything.
If a number can be derived (sales from meter/dip deltas × price), the user should never type it.

### P6 — Tenant isolation is sacred (defense in depth)
Fail-closed tenant context in the app layer (already exists in `lib/db/extension.ts`) **plus** PostgreSQL Row-Level Security as a second wall, per-tenant encryption of sensitive fields, and AI tools that can only ever see the caller's tenant.

### P7 — AI is a co-pilot, never an autopilot on money or stock
AI may **observe, explain, summarise, draft, suggest, extract and forecast**. AI may **not** approve, post, pay or delete.
Every AI output that states a number must be **grounded in a tool call** whose result is shown or linkable ("show your work"). Every AI action is audited with model, prompt version, tools called and cost.

### P8 — One source of truth per fact
No duplicated models for the same concept (e.g., `Customer` vs `Organization(EXTERNAL)` vs `Client`; `TankDipping`/`DailyStockReport` vs `DippingSession`; `SalesLog.amountPos/amountTransfer` vs `SalesPayment`). Consolidate, then derive.

### P9 — Opinionated defaults, explicit policies
Prefer one good workflow with **policy knobs** (tolerances, approval thresholds, who absorbs which loss) over N configurable workflows. Policies are versioned and dated so historical reports stay reproducible.

### P10 — Production discipline is a feature
Versioned migrations only (no `prisma db push` in prod), observability from day one, backups with restore drills, feature flags, zero-downtime deploys. Owners trust software that never loses their data.

### P11 — Accessible and inclusive by default
WCAG 2.2 AA is a release gate, not a backlog item. Localised (en, ha, yo, ig, pcm), currency/units always explicit (₦, L), Africa/Lagos time zone everywhere.

### P12 — Compliance-ready
Nigeria Data Protection Act 2023 + GAID 2025 (in force since 19 Sep 2025), NRS (ex-FIRS) e-invoicing (MBS) readiness for large and medium taxpayers, NMDPRA calibration/under-dispensing scrutiny (Sept 2026 circular). Compliance artefacts should come out of normal operations, not be produced separately.

---

## 4. Product surfaces (target)

| Surface | Who | Form factor | Notes |
|---|---|---|---|
| **Platform Console** | OpsTrack staff | Desktop | Tenants, plans, billing, health, support impersonation (audited), AI cost per tenant |
| **Command Center** (exec) | Owner, MD, Finance, Ops Mgr | Desktop + phone | Exception inbox, AI brief, cash/stock position, P&L, approvals |
| **Station App** | Station Mgr, Supervisor, Cashier, Attendant | **Phone-first PWA**, offline | Day open/close, dips, meter readings, receipts, expenses, incidents |
| **Fleet Desk** | Logistics/Procurement, Accountant | Desktop | Orders, dispatch board, trips, settlements, ledger |
| **Driver App** | Drivers (internal + transporter) | Phone (PWA → Expo later) | Trip legs, check-ins, POD with photo/GPS/signature, incidents |
| **Partner Portal** | Transporters, suppliers | Web | Invitations, trips, fee statements, deductions, documents |
| **Client Portal** | B2B fleet clients | Web + phone | Wallet, vehicles, drivers, limits, consumption analytics, invoices |
| **WhatsApp channel** | Owners, managers, drivers, clients | WhatsApp | Briefs, alerts, approvals (deep-link), AI Q&A, receipt upload |
| **Public API + MCP server** | Integrators, AI agents | API | Read/write API with scoped tokens; MCP for AI assistants |

---

## 5. Personas

Each persona lists **jobs-to-be-done (JTBD)**, **pains today**, and **what "great" looks like**. User stories live in `05-user-stories.md` and reference these IDs.

### Platform

#### PA-1 · Platform Super Admin ("Hauwa", OpsTrack ops lead)
- **JTBD:** onboard tenants fast, keep them healthy and paying, resolve support without touching prod DB.
- **Pains:** manual subscription records, no tenant health signals, no safe impersonation, cron/backup state invisible.
- **Great:** a tenant health score (activity, close compliance, errors, AI usage, payment status), self-serve onboarding, plan/limit enforcement, audited "view as" support mode.

### Tenant executives

#### EX-1 · Owner / MD ("Alhaji Musa", 12 stations + 8 trucks, Kano/Kaduna)
- **JTBD:** know every morning: how much was sold, how much cash is where, how much product is in tanks/trucks, who is stealing, what to buy next.
- **Pains:** calls 12 managers daily; numbers arrive late in WhatsApp screenshots/Excel; can't trust them; discovers losses weeks later.
- **Great:** a 7am **AI Morning Brief** on WhatsApp + app ("Yesterday: ₦48.2m sales, 3 stations closed late, Station Zaria PMS variance −640 L (2.1%) — likely meter/price mismatch, see evidence"), one-tap drill-down, approvals from phone, ask questions in plain Hausa/English.

#### EX-2 · Finance Manager / Accountant ("Ngozi")
- **JTBD:** reconcile sales to POS/bank, pay suppliers/transporters correctly, chase receivables, close the month.
- **Pains:** POS and transfer receipts are photos; bank statements are separate; balances drift; supplier/transporter deductions computed in heads.
- **Great:** bank-statement import + auto-match, OCR'd receipts, ageing reports, supplier/transporter statements, period lock, exports to accounting/e-invoicing.

#### EX-3 · Operations / Area Manager ("Tunde", oversees 5 stations)
- **JTBD:** make sure stations open/close properly, stock never runs out, variances investigated, staff disciplined.
- **Pains:** no single view of which station hasn't closed; reorders are gut feel; incidents scattered.
- **Great:** station-day board (open/closed/approved/exceptions), reorder suggestions with days-of-cover, incident triage queue.

### Station

#### ST-1 · Station Manager ("Ibrahim")
- **JTBD:** run the day: open, receive product, set prices on instruction, close, submit cash.
- **Pains:** many screens per tank; re-enters numbers; corrections require back-and-forth; no offline.
- **Great:** a **Day Close wizard** (dips → meter → payments → expenses → submit) that takes < 10 minutes for a 6-tank station, works offline, shows variance live.

#### ST-2 · Supervisor / Cashier ("Blessing")
- **JTBD:** collect attendants' cash/POS/transfer, reconcile per shift, lodge to bank.
- **Pains:** shift reconciliation model exists (`ShiftLog`) but isn't the daily flow; lodgements not tracked.
- **Great:** per-attendant shift sheet, cash count with denominations, lodgement slip capture, shortages assigned to attendant.

#### ST-3 · Pump Attendant ("Sani")
- **JTBD:** record opening/closing meter, declare takings, report faults.
- **Pains:** low literacy, shared phones, English-only UI.
- **Great:** PIN login on shared device, pictorial UI in Hausa, photo of totalizer, one-tap fault report.

### Fleet

#### FL-1 · Logistics / Dispatch Manager ("Emeka")
- **JTBD:** turn procurement orders into trips, assign trucks/drivers, track arrival, handle losses.
- **Pains:** no dispatch board; no live status from drivers; losses discovered at delivery.
- **Great:** dispatch board (Kanban by trip status), driver check-ins with GPS, ETA, document-expiry alerts, loss incidents with evidence.

#### FL-2 · Procurement Officer ("Zainab")
- **JTBD:** buy product at the best landed cost, pay suppliers correctly, claim shortages.
- **Great:** supplier price history, landed-cost calculator, shortage claims workflow, supplier statement.

#### FL-3 · Driver ("Yakubu", internal or transporter's)
- **JTBD:** know where to go, prove delivery, get paid fairly.
- **Pains:** no login today; disputes over shortages; paper waybills.
- **Great:** phone app: trip legs, "arrived/loading/departed/delivered" check-ins, POD photo + seal numbers + receiver signature, in-transit incident report, offline.

#### FL-4 · Transporter (external haulage company owner)
- **JTBD:** accept jobs, track own trucks, see fee and deductions transparently.
- **Great:** Partner Portal: invitations, trips, fee statements, deductions with evidence, documents (KYC, truck papers).

### External customers

#### CL-1 · B2B Client Admin (logistics company buying fuel on account)
- **JTBD:** control fuel spend by vehicle/driver, top up wallet, pay invoices.
- **Great:** limits per vehicle/driver/day, approval rules, consumption analytics (L/100km via odometer), monthly statements, Paystack funding, e-invoice compliant invoices.

#### CL-2 · Client Driver
- **JTBD:** get fuel quickly at an authorised station.
- **Great:** QR/PIN dispense authorisation, SMS/WhatsApp receipt.

#### CL-3 · Wholesale customer / partner station (receives bulk deliveries)
- **JTBD:** receive product, confirm quantity, pay.
- **Great:** delivery notification, digital receipt confirmation, statement of account.

---

## 6. Domain glossary (Nigerian downstream)

| Term | Meaning in OpsTrack |
|---|---|
| **PMS** | Premium Motor Spirit (petrol) |
| **AGO** | Automotive Gas Oil (diesel) |
| **DPK** | Dual Purpose Kerosene |
| **LPG** | Liquefied Petroleum Gas (cooking gas) |
| **Dipping / dip** | Manual tank level measurement (dip stick, cm → litres via calibration/strapping chart) |
| **ATG** | Automatic Tank Gauge (electronic probe reporting level, water, temperature) |
| **Totalizer / meter reading** | Cumulative litres counter on a pump nozzle |
| **Waybill** | Document accompanying product from depot to station (truck, driver, litres loaded) |
| **Depot** | Loading terminal where trucks lift product |
| **Transporter / haulier** | Company owning trucks that carry product (may be internal or external) |
| **Shortage** | Litres received less than litres loaded/despatched |
| **Landed cost** | Product price + loading cost + transport per litre |
| **DSR** | Daily Sales Report |
| **Lodgement** | Depositing cash takings into the bank |
| **NMDPRA** | Nigerian Midstream & Downstream Petroleum Regulatory Authority |
| **NRS / MBS** | Nigeria Revenue Service (ex-FIRS) / Merchant-Buyer Solution e-invoicing platform |
| **NDPA / GAID** | Nigeria Data Protection Act 2023 / General Application & Implementation Directive 2025 |

---

## 7. Sources

- Competitor landscape: [Petrosoft SmartPump at MEA Energy (BusinessDay)](https://businessday.ng/companies/article/mea-energy-deploys-smartpump-tech-to-automate-fuel-retail-across-nigeria-2/), [Fuelmetrics Epump "Always-On" (TechCabal)](https://techcabal.com/?p=168095), [Tango fuel app (AllAfrica)](https://allafrica.com/stories/202610010491.html), [Top fuel cards in Nigeria (TechEconomy)](https://techeconomy.ng/5-top-fuel-cards-and-fleet-management-products-in-nigeria), [First unmanned fuel station (AllAfrica)](https://allafrica.com/stories/202601070460.html)
- Regulation: [NMDPRA under-dispensing / licence revocation (Nairametrics, Sept 2026)](https://nairametrics.com/2026/09/22/nmdpra-threatens-licence-revocation-for-petrol-stations-under-dispensing-products/), [NDPA GAID 2025 (NDPC PDF)](https://ndpc.gov.ng/wp-content/uploads/2025/07/NDP-ACT-GAID-2025-MARCH-20TH.pdf), [GAID insights (DLA Piper)](https://privacymatters.dlapiper.com/2025/06/nigeria-ndpc-issues-gaid-key-compliance-insights/), [NRS e-invoicing timeline (Sovos)](https://sovos.com/regulatory-updates/vat/nigeria-nrs-publishes-e-invoicing-timeline/), [E-invoicing explainer (TechCabal)](https://techcabal.com/2026/04/16/all-you-need-to-know-about-e-invoicing-in-nigeria/)
- Vendor claims are press-sourced and unverified; e-invoicing dates for medium and emerging taxpayers differ across sources, so confirm against the NRS public notice.
