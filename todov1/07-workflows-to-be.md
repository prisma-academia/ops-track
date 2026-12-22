# 07 — Target Workflows (To-Be)

> **Status:** Draft v1 · **Depends on:** `05` stories, `06` lifecycles · **Feeds:** `08` (services/events), `11` (screens), `12` (AI touchpoints), `19`
>
> **Design rules applied to every workflow:**
> 1. **Capture once, at the source, with evidence.** Photos/OCR/meter readings go in at the time of the event, on the phone, offline if needed.
> 2. **The system computes; people explain exceptions.** No typing of numbers the system can derive.
> 3. **Never block operations on back-office review.** Flag, don't stop (e.g., the next day opens while yesterday awaits approval).
> 4. **Maker ≠ checker** on every money step; approvals carry limits.
> 5. **Every step emits a domain event** (outbox). Events drive notifications, read models, AI briefs and webhooks.
> 6. **AI proposes, humans dispose** (`12`). The 🤖 marker shows AI touchpoints.

Legend: 🟢 happy path · 🟠 exception path · 🤖 AI touchpoint · 🔒 SoD/approval control · 📴 works offline.

---

## W1 — Station Day: open → operate → close → review → lock ★

**Actors:** ST-3 attendant, ST-2 supervisor/cashier, ST-1 manager, EX-3 reviewer (area manager or finance).
**Replaces:** per-tank sessions + separate closings + separate sales logs + per-payment approvals.

```mermaid
sequenceDiagram
  autonumber
  participant A as Attendant (ST-3) 📴
  participant S as Supervisor/Cashier (ST-2) 📴
  participant M as Station Manager (ST-1) 📴
  participant SYS as OpsTrack (server + worker)
  participant R as Reviewer (EX-3)
  M->>SYS: Open day: opening dips (cm→L via strapping) + nozzle opening meters
  SYS-->>M: Expected opening vs entered; price snapshot per product (PriceService)
  Note over SYS: Evt StationDayOpened
  A->>SYS: Nozzle check-in (assigned nozzles, opening meter photo optional)
  loop During the day
    S->>SYS: Tenders as they occur: POS batch, transfers (🤖 snap-to-fill), client dispenses, credit sales
    S->>SYS: Safe drops (cash)
    SYS-->>S: Live expected vs collected per attendant
  end
  A->>SYS: Nozzle check-out: closing meter (photo)
  S->>SYS: Cash count per attendant → short/over per attendant
  M->>SYS: Start close: closing dips all tanks
  SYS-->>M: 🤖 Day Close Assistant: book vs dip vs meter variance, missing items, plain-language hints
  M->>SYS: Submit day (explanations for out-of-tolerance items)
  Note over SYS: Evt StationDaySubmitted → exceptions auto-created (TANK_VARIANCE, CASH_SHORTAGE...)
  SYS->>SYS: Auto-match tenders: OCR fields ↔ bank/POS feed (when connected)
  R->>SYS: Open reconciliation board (green = matched, amber = needs eye, red = exception)
  R->>SYS: 🔒 Bulk verify matched items; review ambers; resolve or return
  alt All clear
    R->>SYS: Approve day (reviewer ≠ submitter)
    SYS->>SYS: Post ledger journals (revenue, COGS, cash/bank/receivables), SALE stock movements
    Note over SYS: Evt StationDayApproved → read models + Morning Brief facts
  else Needs fix
    R->>SYS: Return for fix (reason) 🟠
    SYS-->>M: Notification with reason; resubmission diff tracked
  end
  SYS->>SYS: Auto-lock T+N days or at period close
```

**Key rules**
- **Sales measurement mode** per station, as a tenant policy: `METER` (recommended; sales = Σ nozzle meter deltas, dip used for variance), `DIP` (legacy behaviour; sales = opening + receipts − closing), or `HYBRID` (meter for value, dip for stock). Migration default is `DIP` for existing tenants, with guided switch-over.
- **Variance:** `bookStock = opening + receipts − meterSales ± adjustments`; `varianceL = closingDip − bookStock`; tolerance per product/tank (default 0.5% of throughput, configurable); evaporation allowance option for PMS.
- **Expected cash** = Σ(meter litres × server price, split at price-change boundaries) − client-account dispenses − credit sales.
- **Short/over** is computed per attendant (nozzle assignment) and per day; shortages become `CASH_SHORTAGE` exceptions → resolution `STAFF_RECEIVABLE`/`WRITE_OFF`.
- **The next day can open when the previous day is ≥ Submitted** (no longer requires Approved). Late review no longer stops trading.
- 📴 **Offline:** open, tenders, check-in/out, close and submit queue locally with client-generated IDs + idempotency keys. Server reconciles on sync; conflicts (e.g., a price changed while offline) produce an exception, not a rejection.

**Metrics:** time from shop close to Submitted (target < 30 min); time Submitted→Approved (target < 24 h); % tenders auto-matched (target ≥ 70% by Phase 3); reconciled-litre rate ≥ 98% (north-star).

---

## W2 — Cash custody & bank lodgement

```mermaid
flowchart LR
  A[Attendant cash at check-out] -->|count| B[Supervisor cash-up per attendant]
  B -->|short/over| X1{{CASH exception}}
  B --> C[Safe drop log]
  C --> D[Lodgement: teller/slip photo 🤖 OCR]
  D --> E[Cash-in-transit / in-bank pending]
  E --> F{Bank statement import or feed}
  F -->|matched| G[Reconciled ✔ ledger: Cash→Bank]
  F -->|unmatched after N days| X2{{LODGEMENT_MISSING exception}}
```

- Cash-in-hand ledger account per station; every safe drop and lodgement is a journal entry.
- Lodgement evidence is OCR-prefilled (amount, date, bank, account, teller number), and duplicate slips are detected by hash + reference.
- **Bank reconciliation** (EX-2): statement import (CSV/XLSX/PDF, later an open-banking feed via an aggregator, ADR-INT-02) → rule-based matcher (amount ± tolerance, date window, narration tokens, POS terminal ID) → suggestions with confidence → accept in bulk. POS settlements are matched per terminal batch with T+1 lag.

---

## W3 — Product receipt (truck at station) with three-way match ★

```mermaid
sequenceDiagram
  autonumber
  participant D as Driver (FL-3) 📴
  participant M as Station Manager (ST-1) 📴
  participant SYS as OpsTrack
  participant F as Fleet desk / Procurement
  D->>SYS: Arrived (geofence or check-in), ETA history
  M->>SYS: Arrival checks: plate, driver, seals vs loading ticket, photos
  M->>SYS: Before-dip per tank (session may be open)
  M->>SYS: Discharge → after-dip per tank
  SYS-->>M: Received litres vs waybill vs loading ticket (temp-corrected where data exists)
  alt Within product tolerance
    SYS->>SYS: Receipt Reconciled → stock DELIVERY movement, inventory at landed cost, transporter leg Delivered
  else Over tolerance
    SYS->>SYS: Receipt Disputed → RECEIPT_SHORTAGE exception with attribution (supplier policy snapshot)
    F->>SYS: 🔒 Resolve: SUPPLIER_CREDIT / TRANSPORTER_DEDUCTION / COMPANY_ABSORBED
  end
  M->>D: POD (signature/photo) → driver & transporter notified
```

- **No more blocking** on open sessions/unapproved sales (W1 rule 3). Receipts are attributed to the open session.
- **Quick complete without dips is removed.** For stations without tank access to measure, use an explicit `RECEIVED_UNMEASURED` path that requires manager approval and raises an exception.
- Cancelling a receipt after dips posts **reversal** movements.
- 🤖 Waybill and loading-ticket OCR prefill the expected litres, product, truck, seals and depot.

---

## W4 — Price change (single path, controlled)

```mermaid
flowchart TB
  P[Price admin proposes: products × stations × price × effectiveAt] --> V{Within ±X% and actor has price:approve?}
  V -->|yes, policy auto-approve| AP[Approved]
  V -->|no| Q[🔒 Approval queue: approver ≠ proposer]
  Q --> AP
  AP --> S{effectiveAt in future?}
  S -->|yes| SCH[Scheduled → notify stations T-60 min]
  S -->|no| EFF
  SCH -->|job at effectiveAt| EFF[Effective]
  EFF --> SPLIT[For each open StationDay: prompt interim meter reading/dip → price segment boundary]
  SPLIT --> N[Notify managers + update B2B dispense price]
```

- **Only `PriceService.propose()` writes prices.** Session-open and legacy dip routes stop accepting prices.
- Back-dating beyond a short window (default 2 h) requires owner approval and creates an audit exception.
- Price segments make expected cash correct across mid-day changes, which restores the capability removed in commit `cf94765`.
- 🤖 AX-5 simulator shows the margin impact before approval.

---

## W5 — B2B credit/prepaid dispense at the pump ★

```mermaid
sequenceDiagram
  autonumber
  participant CD as Client driver (CL-2)
  participant AT as Attendant (ST-3) 📴*
  participant SYS as OpsTrack
  participant CA as Client admin (CL-1)
  CD->>AT: Shows rotating QR (or gives PIN)
  AT->>SYS: Scan QR → vehicle, driver, client resolved
  SYS-->>AT: Server price, remaining limits (vehicle/driver/client/day), balance or credit, approval policy
  AT->>SYS: Enter litres (≤ tank capacity, ≤ limits)
  alt Within limits & policy
    SYS->>SYS: Authorised → Dispensed (atomic balance update, ledger, stock via day tender CLIENT_ACCOUNT)
  else Needs approval
    SYS->>CA: WhatsApp/push: Approve 250 L AGO for KAN-123-XY? (signed link, TTL 30 min)
    CA->>SYS: Approve / Deny
    SYS-->>AT: Result
  end
  SYS->>CA: Receipt (WhatsApp/SMS/email) with litres, price, station, time, balance
```

- 📴* **Offline at the pump**: allowed only for prepaid clients with a cached allowance per vehicle (signed, short TTL) and the QR verified offline (TOTP secret). On sync, server validation happens; overdraw beyond the cached allowance raises an exception. Postpaid/credit dispense requires online.
- Limits are evaluated in the **tenant timezone**. Concurrency-safe: conditional update `WHERE balance >= amount` or `SELECT … FOR UPDATE`.
- Voids: supervisor only, with reason → reversal entries, and the client is notified.

---

## W6 — Client billing, collections & cash application

```mermaid
flowchart LR
  D[Dispenses / deliveries] --> J[Billing-cycle job per client]
  J --> I[Draft invoice: lines, VAT, totals]
  I -->|auto-issue policy or review| IS[Issued + PDF + NRS IRN when enabled]
  IS --> N1[Send email/WhatsApp with pay link + DVA details]
  N1 --> P{Payment}
  P -->|Paystack card/transfer/DVA webhook| V[Verify amount+currency → allocate to invoice(s)]
  P -->|bank transfer to tenant account| BR[Bank reconciliation match]
  V --> ST[Paid / PartPaid]
  BR --> ST
  IS -->|due date passed| OD[Overdue → dunning: T+1, T+7, T+14 🤖 drafted messages]
  OD -->|limit/overdue policy| CH[Credit hold → dispense blocked]
```

- **Cash application rules:** oldest-first by default; customer-specified invoice if the reference matches; overpayment → credit balance; under-payment → PartPaid.
- **The "Settle Debt" bug is replaced** by an explicit `DEBT_SETTLEMENT` purpose that reduces the receivable (`10` SEC-009).
- 🤖 AU-5 client assistant answers "why was I charged …" with citations to dispense records; collections copilot drafts reminders per customer history.

---

## W7 — Procurement → dispatch → trip → delivery (Fleet) ★

```mermaid
sequenceDiagram
  autonumber
  participant PO as Procurement (FL-2)
  participant DM as Dispatch (FL-1)
  participant DR as Driver (FL-3) 📴
  participant TR as Transporter (FL-4)
  participant SYS as OpsTrack
  PO->>SYS: Order (supplier, depot ref, product, qty, price) → 🔒 approve if > limit → Confirmed
  SYS-->>DM: Order appears on dispatch board (litres remaining to lift)
  DM->>SYS: 🤖 Suggest trucks (capacity fit, docs valid, availability, loss history, rate)
  DM->>SYS: Assign truck + driver (server checks capacity, double-booking, doc validity)
  opt External transporter
    SYS->>TR: Job offer (portal/WhatsApp) → accept/decline (TTL)
  end
  DR->>SYS: Check-in at depot (geofence) → Loaded: loading ticket 🤖 OCR, seals, photos → Departed
  SYS-->>DM: Live tracker (check-ins/GPS), ETA, demurrage clock
  DR->>SYS: Arrived → drop(s): station receipt (W3) or customer POD
  SYS->>SYS: Volume invariant: loaded = Σ received + returned + lost(with cause)
  SYS->>SYS: Trip → Delivered → SettlementPending; Order status derived (Lifting/InTransit/Delivered)
```

- **Master data replaces free text:** depots, destinations (stations/customer sites), lanes with standard rates and expected transit times.
- **Delivery types:** `STATION_RECEIPT` (internal → inventory transfer at landed cost; external org → sale), `CUSTOMER_DROP` (sale), `EX_DEPOT_PICKUP` (customer collects; sale without a trip).
- **Incidents** (breakdown/accident/robbery/diversion) → exception with evidence; losses classified with economic impact.
- **Trip advances** (diesel, tolls, feeding, union levies) issued against the trip and settled with receipts in W8.

---

## W8 — Trip & transporter settlement ★

```mermaid
flowchart TB
  T[Trip Delivered/Lost] --> C[SettlementService.compute]
  C --> G[Gross fee = Σ legs: origin-depot flat + litres × lane rate + onward drops]
  C --> DED[Deductions: chargeable shortage × basis, transit losses by impact, advances, damages]
  G --> NET[Net payable = gross − deductions]
  DED --> NET
  NET --> F{Finance review 🔒 ≠ preparer}
  F -->|approve| FR[Settled: amounts frozen, settings snapshotted]
  F -->|dispute from transporter portal| DS[Disputed → adjustment entries → recompute]
  FR --> PAY[Payments post to transporter payable — paid is derived]
  FR --> NEG{Net < 0?}
  NEG -->|yes| AR[Transporter receivable + ageing]
```

- **One formula** in one domain service, unit- and property-tested. It replaces the 5 current formulas; the snapshot of tenant settings (deduction basis, origin fee) is taken at trip creation.
- **Periodic statements** per transporter (weekly/monthly) aggregate settled trips, payments and balance.
- **Migration** of `netTransportFeePaid`: recompute `feeGross/deductions/feeNet` from history, derive "paid" from transactions, and flag trips where stored ≠ derived for finance review (`09` §8).

---

## W9 — Month-end close

```mermaid
flowchart LR
  S[Finance starts soft-close] --> C1{All station days approved?}
  C1 -->|no| L1[List + nudge owners]
  C1 -->|yes| C2{All trips settled / accrued?}
  C2 -->|no| L2[Accrue unsettled trips]
  C2 -->|yes| C3{Bank accounts reconciled?}
  C3 -->|no| L3[Reconciliation queue]
  C3 -->|yes| C4[Stock count adjustments posted]
  C4 --> C5[Review P&L by station / order / consolidated]
  C5 --> CL[🔒 Close & lock period]
  CL --> BP[🤖 Board pack + narrative AX-7]
```

Corrections after close post to the next period as adjustments referencing the original.

---

## W10 — Tenant onboarding (self-serve or assisted)

1. Lead (demo form, now reachable) → 🤖 qualification (AP-3) → platform converts in one click (US-1.1), or the prospect self-serves with email verification, captcha and a trial plan.
2. **Setup wizard:** organisation → modules → stations → tanks (with strapping chart upload) → pumps/nozzles → staff & roles → prices → bank accounts & POS terminals → opening stock → first day.
3. **Imports:** Excel templates for stations/tanks/nozzles, customers/clients, trucks/drivers/transporters, opening balances (AR/AP/stock). Validation preview, idempotent apply.
4. 🤖 "Describe your business" → draft configuration to review.
5. **Go-live checklist:** first Station Day submitted, first receipt recorded, first price change, Morning Brief subscribed.

---

## W11 — Exception handling (cross-cutting)

```mermaid
flowchart LR
  SRC[System rule / user report / 🤖 risk signal] --> O[Open exception: type, severity, owner by routing rules, SLA]
  O --> T[Triaged] --> I[Investigating 🤖 Explain]
  I --> R[Resolved: typed resolution → postings]
  R --> V{Verifier ≠ resolver 🔒}
  V -->|confirm| CL[Closed]
  V -->|reject| I
  O -. SLA breach .-> E[Escalated to next level + notify]
```

Routing rules by type × station × amount; SLA defaults (critical 4 h, high 24 h, medium 72 h); weekly exception digest for owners.

---

## Workflow → service → event map (for `08`)

| Workflow | Domain service(s) | Key events |
|---|---|---|
| W1 | `StationDayService`, `TankSessionService`, `TenderService`, `VarianceService` | `StationDayOpened/Submitted/Approved/Reopened`, `TenderCaptured/Verified`, `VarianceDetected` |
| W2 | `CashService`, `BankReconService` | `SafeDropRecorded`, `LodgementRecorded`, `BankLineMatched` |
| W3 | `ReceiptService` | `ReceiptArrived/Discharged/Reconciled/Disputed` |
| W4 | `PriceService` | `PriceProposed/Approved/Effective` |
| W5 | `ClientAccountService`, `DispenseService` | `FuelAuthorised/Dispensed/Voided`, `ClientCreditHold` |
| W6 | `BillingService`, `CollectionsService`, `PaymentService` | `InvoiceIssued/Paid/Overdue`, `PaymentReceived/Allocated` |
| W7 | `OrderService`, `DispatchService`, `TripService`, `DeliveryService` | `OrderConfirmed`, `TripAssigned/Loaded/Departed/Arrived/Delivered`, `IncidentReported` |
| W8 | `SettlementService` | `TripSettled`, `TransporterStatementIssued` |
| W9 | `PeriodService`, `LedgerService` | `PeriodSoftClosed/Closed/Reopened` |
| W10 | `TenantService`, `ImportService` | `TenantProvisioned`, `ImportCompleted` |
| W11 | `ExceptionService` | `ExceptionOpened/Escalated/Resolved/Closed` |
