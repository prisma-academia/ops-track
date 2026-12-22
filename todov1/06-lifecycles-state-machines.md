# 06 — Lifecycles & State Machines (As-Is → To-Be)

> **Status:** Draft v1 · **Owner:** Product + Eng · **Depends on:** `02` principles, `03` audit · **Feeds:** `07` workflows, `08` architecture (state-machine engine), `09` data model, `19` backlog
>
> **Core finding:** status fields today are mostly **labels set by hand**, and the server accepts most transitions from most states. Examples:
> - Order status: any status from any status (`app/api/tenant/fleet/orders/[id]/route.ts`).
> - SalesPayment can flip `APPROVED → REJECTED → APPROVED`, writing a duplicate SALE stock movement.
> - Expense can move in any direction, and the ledger row from the first approval is never reversed.
> - Ticket `RESOLVED` can be changed again, and `CLOSED` is never set.
> - Waybill allocation can jump `DISPATCHED → COMPLETED` with no dip and no stock movement.
>
> **To-be rule:** every lifecycle below is implemented as an **explicit server-side transition table** (one `lib/domain/<aggregate>/machine.ts` per aggregate, see `08`). Each transition declares: *from*, *to*, *actor permission*, *guards*, *side-effects* (ledger postings, stock movements), and *domain event* emitted to the outbox. Any transition not in the table is rejected with `409 INVALID_TRANSITION`.

## Conventions
- **Actor** uses permission names from the RBAC v2 catalogue (`10`).
- **SoD** = segregation of duties: the actor of this transition ≠ the actor of the named earlier transition.
- **Evt** = domain event name (past tense) written to the outbox, which drives notifications, AI briefs, read-model refresh and webhooks.
- **Lock** = the object becomes immutable; changes only via a reversal transaction.

---

## L1 · Tenant (platform)

**As-is:** `TenantStatus` ACTIVE/SUSPENDED/ARCHIVED + trial dates + manual `TenantSubscription` rows. The trial/subscription cron routes exist but **nothing schedules them on Dokploy**, so trials never expire. A suspended tenant is redirected to `/maintenance` (pages only).

```mermaid
stateDiagram-v2
  [*] --> Lead: demo request / signup
  Lead --> Provisioning: approve or self-serve verify
  Provisioning --> Trial: owner activated
  Trial --> Active: subscription recorded / paid
  Trial --> Expired: trial end (job)
  Expired --> Active: payment
  Active --> PastDue: invoice overdue (job)
  PastDue --> Active: payment
  PastDue --> Suspended: grace ends (job)
  Active --> Suspended: platform action (reason)
  Suspended --> Active: reinstate
  Suspended --> Archived: 90 days or request
  Archived --> Deleted: retention end + export delivered
  Deleted --> [*]
```

| Transition | Actor | Guards | Side-effects | Evt |
|---|---|---|---|---|
| Lead → Provisioning | platform `tenants:write` or self-serve OTP | slug valid/not reserved | create tenant, owner invite, default policies, seed roles | `TenantProvisioned` |
| Trial → Expired | system (worker, daily 00:05 WAT) | `trialEndsAt < now` and no active subscription | read-only mode (not lock-out): view and export allowed, writes blocked | `TrialExpired` |
| Active → PastDue → Suspended | system | invoice overdue N days (plan policy) | banner + emails at T-7/T-3/T0/T+3 | `TenantPastDue`, `TenantSuspended` |
| * → Suspended | platform | reason required | **API also blocked**, not only pages; clients' portal blocked | `TenantSuspended` |
| Archived → Deleted | system | export delivered; NDPA retention satisfied | hard delete + object storage purge + backup expiry note | `TenantDeleted` |

---

## L2 · Staff user (tenant)

**As-is:** invite → `mustChangePassword` → ACTIVE; ban/unban; lockout via `failedLoginAttempts`. Push tokens are **never removed** on logout/ban, so a shared station phone keeps receiving the previous user's notifications. There is no offboarding.

```mermaid
stateDiagram-v2
  [*] --> Invited
  Invited --> PendingActivation: link opened
  PendingActivation --> Active: password set (+ optional 2FA)
  Invited --> Expired: 7 days
  Active --> Locked: N failed logins
  Locked --> Active: timeout or admin unlock
  Active --> Suspended: admin (reason)
  Suspended --> Active: admin
  Active --> Offboarded: admin offboard
  Suspended --> Offboarded
  Offboarded --> [*]
```

**Offboarding side-effects (new):** revoke all sessions, remove push tokens, unassign stations, reassign open approvals/tickets, keep audit identity (never hard-delete users who authored records).

---

## L3 · Station Day (**new aggregate**, the backbone of station operations)

**As-is:** no "day" or "shift" concept. Dipping sessions per tank, sales logs per closing, payments reviewed one by one; no close, no lock, no period. A pending or rejected sale **blocks the next session opening and truck discharge**, which causes demurrage.

**To-be:** one `StationDay` per station per business date (Africa/Lagos), aggregating tank sessions, meter readings, tenders, expenses, receipts, lodgements and exceptions.

```mermaid
stateDiagram-v2
  [*] --> Scheduled
  Scheduled --> Open: manager opens (opening dips + meters)
  Open --> Closing: manager starts close
  Closing --> Open: cancel close
  Closing --> Submitted: all tanks closed, tenders entered
  Submitted --> UnderReview: reviewer picks up
  UnderReview --> Approved: all checks pass or exceptions accepted
  UnderReview --> ReturnedForFix: reviewer returns (reason)
  ReturnedForFix --> Submitted: station resubmits
  Approved --> Locked: period close or auto-lock T+N days
  Approved --> Reopened: owner reopen (reason)
  Reopened --> Submitted
  Locked --> [*]
```

| Transition | Actor | Guards | Side-effects | Evt |
|---|---|---|---|---|
| Scheduled → Open | `station.day:operate` (station member) | previous day ≥ Submitted (**not** Approved: don't block operations); opening dip within tolerance of expected closing or explained | creates one `TankSession` per active tank; captures price snapshot per product **from PriceControl (server)** | `StationDayOpened` |
| Closing → Submitted | `station.day:operate` | every tank session closed; meter readings for every active nozzle (if meter mode on); tenders entered; expenses attached | computes **book vs dip variance**, **meter vs dip variance**, **expected vs collected cash**; creates exceptions over tolerance | `StationDaySubmitted` |
| UnderReview → Approved | `station.day:approve` | **SoD** ≠ submitter; all payments verified or rejected with an exception raised; no blocking exceptions | posts revenue + COGS + cash/bank/receivable journals to the **ledger**; posts SALE stock movements | `StationDayApproved` |
| Approved → Reopened | owner `station.day:reopen` | reason; period not locked | **reversal journals** for the day; status Reopened | `StationDayReopened` |
| Approved → Locked | system/finance | period close | immutable | `StationDayLocked` |

**Offline:** `Open`, `Closing` and `Submitted` transitions can be performed offline. The client generates the `StationDay.id` and an `Idempotency-Key` per command, and the server applies them in order on sync (see `08` §Offline sync).

---

## L4 · Tank session (dip-based) within a Station Day

**As-is:** `DippingSession` OPEN → COMPLETED. The "one open session per tank" check runs outside the transaction (race). The closing and the sales log are **two separate requests**, which can leave a closing without a sale. `pricePerLiter` comes from the request body. Corrections rewrite history and don't recompute downstream sessions.

```mermaid
stateDiagram-v2
  [*] --> Open: opening dip (server price snapshot)
  Open --> Open: intermediate reading (ROUTINE)
  Open --> Closed: closing dip (END_OF_DAY)
  Closed --> Corrected: correction (reason, before approval only)
  Corrected --> Closed
  Closed --> [*]
```

- **Invariant:** a partial unique index guarantees one `Open` session per tank.
- **Atomic:** closing a session **creates the Sale in the same DB transaction** at the server-resolved price effective at `closedAt`.
- **Corrections** after StationDay approval are **not allowed** in place. Reopen the day, which produces reversal + new entries.
- **Volume model:** session stores `openingLitres`, `receiptsLitres` (from product receipts during the session), `closingLitres`, `bookSalesLitres` (meter, if meter mode), `dipSalesLitres = opening + receipts − closing`, `varianceLitres = dipSales − meterSales`.

---

## L5 · Sale & tender (payment) verification

**As-is:** `SalesLog` status is computed from payment statuses, but corrections overwrite it to PARTIAL, giving PARTIAL two meanings. **APPROVED never checks that collected ≥ expected.** There is no CASH method; cash shortfalls become "debt" child sales. `STATION_SALE` transactions are written **before approval** and never reversed.

**To-be:** a sale is a computed fact of the session; tenders are evidence to verify.

```mermaid
stateDiagram-v2
  state Tender {
    [*] --> Captured: amount + method + evidence
    Captured --> AutoMatched: bank/POS feed or OCR match
    Captured --> PendingReview
    AutoMatched --> Verified
    PendingReview --> Verified: reviewer (SoD)
    PendingReview --> Rejected: reviewer + reason
    Rejected --> Captured: station replaces evidence/amount
    Verified --> Voided: reopen day (reversal)
  }
```

| Sale settlement state (derived, not stored by hand) | Rule |
|---|---|
| `Unsettled` | Σ verified tenders = 0 |
| `PartiallySettled` | 0 < Σ verified < expected − tolerance |
| `Settled` | \|Σ verified − expected\| ≤ tolerance |
| `Short` | day approved with Σ verified < expected − tolerance → **CashShortage exception** assigned to the responsible attendant/cashier (receivable from staff) |
| `Over` | Σ verified > expected + tolerance → **CashOverage** exception (credit) |

Tender methods (to-be): `CASH`, `POS`, `TRANSFER`, `CLIENT_ACCOUNT` (B2B wallet/credit), `VOUCHER`, `CREDIT_SALE` (named debtor).

---

## L6 · Product receipt (waybill allocation at a station)

**As-is:** DISPATCHED → DELIVERED (arrival checks) → COMPLETED. A "quick complete" path skips dips and stock. Cancel has no reversal. Dips can be edited after COMPLETED. Discharge is **blocked** while the tank has an open session or unapproved sales.

```mermaid
stateDiagram-v2
  [*] --> Dispatched: from fleet trip or manual waybill
  Dispatched --> Arrived: GPS + photos + truck/driver/seal check
  Arrived --> Discharging: before-dip per tank
  Discharging --> Discharged: after-dip per tank
  Discharged --> Reconciled: variance within tolerance
  Discharged --> Disputed: variance over tolerance → exception
  Disputed --> Reconciled: exception resolved (attribution decided)
  Dispatched --> Cancelled: reason (no dips yet)
  Reconciled --> [*]
```

- **Discharge while a session is open is allowed.** The receipt litres are attributed to the open tank session (`receiptsLitres`), so stations no longer stop selling to receive product.
- **Three-way match:** supplier/depot loading ticket (litres loaded, ideally temperature-corrected) ↔ waybill ↔ station discharge (after − before dip).
- **Attribution on Disputed** follows supplier policy (LOCAL → supplier credit, DEPOT → transporter deduction, both with a **tolerance allowance** per product, e.g., 0.3% PMS) and is **snapshotted** on the receipt.

---

## L7 · Procurement Order (fleet)

**As-is:** 9 statuses; IN_TRANSIT, DELIVERED and REJECTED are never set; the server accepts any change; "Mark Assigned" silently hides the order from dispatch; quantity and price can be edited after payments.

**To-be:** status is **derived from trips and settlements**, not clicked.

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Confirmed: price & qty locked (approval if > limit)
  Confirmed --> Lifting: first trip loading
  Lifting --> InTransit: all planned litres loaded
  Lifting --> Lifting: more trips
  InTransit --> Delivered: all litres delivered/returned/lost (accounted)
  Delivered --> Settled: supplier payable = paid (shortage credits applied)
  Settled --> Closed: period close
  Draft --> Cancelled
  Confirmed --> Cancelled: no trips yet
```

Guards: `Σ trip.loaded ≤ order.qty + tolerance`; price/qty edits only in Draft (later via amendment with approval, audited); supplier payment cannot exceed computed payable without an explicit prepayment flag (prepayments become supplier deposits in the ledger).

---

## L8 · Trip (Transport) and its legs

**As-is:** IN_TRANSIT/COMPLETED/CANCELLED/LOSS; no timestamps for dispatched/arrived; trip legs and driver assignments are built but unreachable; capacity, double-booking and licence validity aren't enforced server-side; `netTransportFeePaid` has **two meanings** (net payable vs paid so far).

```mermaid
stateDiagram-v2
  [*] --> Planned
  Planned --> Assigned: truck + driver (capacity, availability, docs valid)
  Assigned --> AtDepot: driver check-in (geofence)
  AtDepot --> Loaded: loading ticket, litres, seals, photos
  Loaded --> InTransit: departed
  InTransit --> Arrived: geofence/check-in at destination
  Arrived --> Delivered: all drops received
  InTransit --> Incident: accident/theft/breakdown
  Incident --> InTransit: resolved, continue
  Incident --> Lost: total loss
  Delivered --> SettlementPending
  Lost --> SettlementPending
  SettlementPending --> Settled: fee frozen (gross, deductions, net)
  Settled --> [*]
  Planned --> Cancelled
  Assigned --> Cancelled
```

- **Timestamps per state** (`assignedAt`, `arrivedDepotAt`, `loadedAt`, `departedAt`, `arrivedAt`, `deliveredAt`, `settledAt`) enable turnaround, demurrage and utilisation metrics.
- **Volume invariant at `Delivered`/`Lost`:** `loaded = Σ received + Σ returned + Σ lost(with cause)`.
- **Settlement freezes money:** `feeGross`, `deductions[]` (each with cause, litres, basis, evidence), `feeNet`. Payments are ledger entries against the transporter payable; **"paid" is always derived**, never stored.

---

## L9 · Delivery (drop to station or customer)

```mermaid
stateDiagram-v2
  [*] --> Scheduled
  Scheduled --> Despatched: trip departed
  Despatched --> Received: receiver confirms litres (station discharge or customer POD)
  Received --> Invoiced: invoice issued (consolidated allowed)
  Invoiced --> PartPaid
  PartPaid --> Paid
  Invoiced --> Paid
  Received --> Disputed: receiver disputes qty/quality
  Disputed --> Received: resolved
  Scheduled --> Cancelled
```

- **Internal transfer vs sale:** a delivery to an **INTERNAL** organisation's station is an **inventory transfer at landed cost** (no revenue, no receivable). Only EXTERNAL organisations/customers produce sales. This removes double-counted margin across the Fleet and Station modules (needs ADR-DM-03 confirmation).
- `receivedAt` timestamp, `receivedBy`, `podEvidence` (photo, signature, GPS).

---

## L10 · Transporter settlement statement (new)

```mermaid
stateDiagram-v2
  [*] --> Draft: period or per-trip
  Draft --> Computed: system computes gross, deductions, net from settled trips
  Computed --> Approved: finance (SoD ≠ preparer)
  Approved --> PartPaid
  PartPaid --> Paid
  Approved --> Paid
  Computed --> Disputed: transporter disputes (portal)
  Disputed --> Computed: adjustment entries
  Paid --> [*]
```

If deductions exceed the fee, the **net becomes a receivable from the transporter** (tracked, ageing). Today it's "recovered outside" and untracked.

---

## L11 · Expense (station or fleet)

**As-is:** any direction among PENDING/APPROVED/REJECTED; first approval's ledger row never reversed; self-approval possible; station expense PATCH approves with **no permission key**; direct "EXPENSE" transactions bypass approval (incl. `PERSONAL`).

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Submitted: receipt + category + amount
  Submitted --> Approved: approver (SoD ≠ submitter; threshold-based level)
  Submitted --> Rejected: reason
  Rejected --> Submitted: fix & resubmit
  Approved --> Paid: payment posted (cash/bank)
  Paid --> Voided: reversal entry (reason)
  Approved --> Voided
```

Policy: amount thresholds → approval levels (station manager ≤ ₦50k, area manager ≤ ₦500k, owner above; tenant-configurable). Owner drawings are **not expenses**; they get a separate `OWNER_DRAWING` journal type.

---

## L12 · Money movement (universal payment record)

All inflows/outflows (customer receipts, supplier/transporter payments, expenses paid, lodgements, wallet top-ups) share one lifecycle:

```mermaid
stateDiagram-v2
  [*] --> Recorded: with Idempotency-Key + evidence
  Recorded --> Posted: journal written (balanced)
  Posted --> Reconciled: matched to bank statement / Paystack settlement
  Posted --> Voided: reversal journal (reason, SoD)
  Reconciled --> [*]
```

No hard deletes of money records (today payments are hard-deleted with hand-written reversal logic).

---

## L13 · Exception (unifies tickets, variances, incidents, discrepancies)

**As-is:** `Ticket` (+`VarianceLog`) with loose transitions; resolving a variance posts no stock adjustment; equipment-fault tickets set the pump to ISSUE and nothing sets it back.

```mermaid
stateDiagram-v2
  [*] --> Open: system or user raised
  Open --> Triaged: owner/assignee + severity + SLA
  Triaged --> Investigating
  Investigating --> Resolved: resolution type chosen
  Resolved --> Closed: verifier (SoD) confirms; postings done
  Resolved --> Investigating: verifier rejects
  Open --> Escalated: SLA breach (job)
  Triaged --> Escalated: SLA breach
  Escalated --> Investigating
  Closed --> [*]
```

| Exception type | Raised by | Resolution types → postings |
|---|---|---|
| `TANK_VARIANCE` (dip vs book/meter) | system on day submit | `WRITE_OFF_LOSS` (stock LOSS + expense), `GAIN_ADJUSTMENT`, `METER_ERROR` (recalibration task), `MEASUREMENT_ERROR` (correction via reopen) |
| `RECEIPT_SHORTAGE` | system on discharge | `SUPPLIER_CREDIT`, `TRANSPORTER_DEDUCTION`, `COMPANY_ABSORBED`, `WITHIN_TOLERANCE` |
| `CASH_SHORTAGE` / `CASH_OVERAGE` | system on day approve | `STAFF_RECEIVABLE`, `WRITE_OFF`, `FOUND` |
| `TRANSIT_LOSS` | driver/dispatcher | per `LossEconomicImpact` + evidence |
| `EQUIPMENT_FAULT` | staff | `REPAIRED` (asset back to ACTIVE), `REPLACED`, `CALIBRATED` |
| `INCIDENT` (safety, theft, robbery) | staff | `REPORTED_TO_POLICE`, `INSURANCE_CLAIM`, `CLOSED_NO_ACTION` |
| `DOCUMENT_EXPIRY` | system | `RENEWED` (blocks dispatch until then) |
| `AI_SIGNAL` (risk radar) | AI worker | `CONFIRMED` → converts to typed exception, `DISMISSED` (feedback to model) |

---

## L14 · B2B client account & fuel authorisation

**As-is:** self-signup is instantly ACTIVE (no KYC/tenant approval); approval rules, client daily max, driver PIN are stored but **never enforced**; dispense price comes from the request (terminal falls back to a hard-coded ₦750); any mobile permission can dispense on credit; balances use read-then-write (race); invoices are never generated; "Settle debt" for postpaid **credits the wallet instead of reducing debt**.

```mermaid
stateDiagram-v2
  state Account {
    [*] --> Applied
    Applied --> UnderReview: KYC docs (CAC/RC, TIN, director ID)
    UnderReview --> Active: tenant approves terms (prepaid/postpaid, limit)
    UnderReview --> Declined
    Active --> CreditHold: over limit or invoice overdue (job)
    CreditHold --> Active: paid
    Active --> Suspended: tenant action
    Suspended --> Active
    Active --> Closed: balance settled + refund
  }
```

```mermaid
stateDiagram-v2
  state FuelAuthorisation {
    [*] --> Requested: driver QR / PIN / fleet-manager pre-auth
    Requested --> PendingApproval: over threshold or policy = CLIENT_ADMIN_ALWAYS
    PendingApproval --> Authorised: client admin approves (WhatsApp/app)
    Requested --> Authorised: within limits
    Authorised --> Dispensed: attendant records litres (server price)
    Authorised --> Expired: TTL (e.g., 30 min)
    Dispensed --> Receipted: SMS/WhatsApp receipt to client
    Dispensed --> Voided: supervisor void (reason) → reversal
  }
```

---

## L15 · Client invoice (postpaid) & statements

```mermaid
stateDiagram-v2
  [*] --> Draft: billing-cycle job aggregates dispenses
  Draft --> Issued: tenant reviews/auto-issues (+ NRS e-invoice IRN when enabled)
  Issued --> PartPaid
  Issued --> Paid
  PartPaid --> Paid
  Issued --> Overdue: due date passed (job) → dunning
  PartPaid --> Overdue
  Overdue --> Paid
  Overdue --> WrittenOff: owner approval
  Issued --> Cancelled: credit note
```

Paystack payments **verify amount and currency**, allocate to oldest invoice first (or a chosen invoice), and overpayment becomes a wallet credit.

---

## L16 · Price change

**As-is:** four write paths (bulk, station POST, session open, legacy dip); no maker-checker, no deviation limit, back-dating allowed; staff can effectively set prices through the session-open body.

```mermaid
stateDiagram-v2
  [*] --> Proposed
  Proposed --> Approved: approver (SoD) — auto if within ±X% and by price admin
  Proposed --> Rejected
  Approved --> Scheduled: effectiveAt in future
  Approved --> Effective: effectiveAt ≤ now
  Scheduled --> Effective: time reached (job) → stations notified, open sessions closed with PRICE_CHANGE closing
  Effective --> Superseded: next price effective
```

- **Single write path:** `PriceService.propose()`. No other route may create `PriceControl` rows.
- **No back-dating** beyond a configurable window (e.g., 2 hours) without owner approval.
- When a price becomes Effective **during an open tank session**, the system records an automatic intermediate reading prompt (or splits by meter reading), so litres sold before and after the change get the right price. This restores the mid-session price change that was disabled (commit `cf94765`) without the drift.

---

## L17 · Accounting period

```mermaid
stateDiagram-v2
  [*] --> Open
  Open --> SoftClosed: finance starts close (checklist)
  SoftClosed --> Open: cancel
  SoftClosed --> Closed: all station days approved, trips settled, bank reconciled
  Closed --> Reopened: owner (reason, audited)
  Reopened --> Closed
```

`Closed` locks all postings dated within the period. Corrections post in the **next open period** as adjustments, with a reference to the original.

---

## L18 · Notification / outbound message

```mermaid
stateDiagram-v2
  [*] --> Created: from domain event or manual broadcast
  Created --> Queued: per recipient × channel (preferences, quiet hours)
  Queued --> Sent
  Sent --> Delivered: provider receipt (Expo receipts, WhatsApp status, SMS DLR)
  Sent --> Failed
  Failed --> Queued: retry with backoff (max N)
  Failed --> DeadLettered
  Delivered --> Read: in-app read / WhatsApp read receipt
```

**As-is:** synchronous in the HTTP request, sequential SMTP, message marked SENT even if all deliveries failed; SMS/WhatsApp hard-coded SKIPPED; no Expo receipts; no retry.

---

## L19 · AI proposal (see `12`)

```mermaid
stateDiagram-v2
  [*] --> Generated
  Generated --> Presented
  Presented --> Accepted: user opens prefilled form and submits normally (audited as human action)
  Presented --> Edited: user changes fields then submits
  Presented --> Dismissed: reason (feedback)
  Presented --> Expired: TTL
```

AI never moves any other lifecycle by itself; acceptance always routes through the regular transition with the human as actor.

---

## L20 · Compliance documents (driver, truck, station)

```mermaid
stateDiagram-v2
  [*] --> Valid
  Valid --> Expiring: T-30/T-14/T-7 (job notifies)
  Expiring --> Valid: renewed (new doc uploaded + verified)
  Expiring --> Expired: expiry date passed
  Expired --> Valid: renewed
```

`Expired` on a **blocking** document type (driver licence, truck road-worthiness, insurance, tank calibration certificate) blocks the dependent transition: trip `Assigned`, or tank use for sale where configured.

---

## Implementation notes (for `08`)

1. **One state-machine helper**, not a library dependency: a typed table `{from, to, guard(ctx), effects(ctx, tx), event}` with a `transition(aggregate, to, ctx)` function that runs inside `prisma.$transaction` with `SELECT … FOR UPDATE` on the aggregate row.
2. **Optimistic concurrency:** every aggregate gets a `version` integer; commands carry `expectedVersion` (mobile/offline-friendly).
3. **Status history table** per aggregate (or a shared `StateTransition` table: aggregateType, aggregateId, from, to, actorId, reason, at, metadata) so timelines and SLA metrics come for free.
4. **Derived statuses** (order, sale settlement, invoice paid state) are **computed in the domain service** and persisted only as a cache refreshed in the same transaction.
5. **Contract tests** for every table: each allowed transition succeeds with the right actor; every other (from, to) pair returns 409; SoD violations return 403.
