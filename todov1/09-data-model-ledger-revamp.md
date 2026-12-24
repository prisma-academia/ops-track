# 09 — Data Model & Ledger Revamp

> **Status:** Draft v1 · **Depends on:** `03` audit, `06` lifecycles, `08` architecture · **Feeds:** `14`, `15` §7 (migrations), `19` (`DM-*`)
>
> **Goal:** one source of truth per fact (P8), with money as double-entry and append-only (P2) and volume conserved (P1). The schema should be tenant-safe at the DB level (P6) and fast for reporting and AI.

---

## 1. Problems in today's schema (≈66 models, 2,185 lines)

| Problem | Examples |
|---|---|
| **Duplicated concepts** | Three counterparty models with their own balances: `Customer` (fleet buyer), `Client` (station B2B), `Organization` (station owner, INTERNAL/EXTERNAL); two dip models (`TankDipping`/`DailyStockReport` legacy + `DippingSession`/`DippingClosing`) |
| **Stored, drifting balances** | `Customer.outstandingBalance` never updated; `Organization.*Balance` dead; `Delivery.paymentReceived`, `Order.paymentPaid`, `Transport.netTransportFeePaid` (two meanings) updated by read-modify-write; `tank.currentLiters` overwritten from dips |
| **Single-entry ledger** | `Transaction` (`fleet_transactions`): INFLOW/OUTFLOW + category + nullable FKs to everything; `STATION_SALE` rows written before approval and never reversed |
| **Denormalised copies** | `SalesLog.amountPos/amountTransfer/*BankAccountId/*ReceiptUrl` copied from `SalesPayment` |
| **Free text where references are needed** | `Order.sourceDepot`, `Transport.destination`, leg origin/destination |
| **Missing tenant keys / guard** | `DippingClosing` has no `tenantId`; 21 tenant models outside the guard |
| **Dead/unused** | `StationRole`, `ClientInvoice` (never created), `TransportInvitation`/`TripLeg`/`DriverAssignment` (unused), `TruckMaintenanceHistory` (display only), `ReservedSlug`, `Permission` table (not authoritative), status values never set |
| **Weak typing of money/time** | `Decimal(12,2)` caps balances near ₦10bn; JS floats in code; no business-date columns |
| **Naming debt** | `parentdeliveryId`, `generateddeliveryId`, `fleet_sales` table for `Delivery` |
| **Migration drift** | `db push` in prod; 6 migrations vs 65 schema commits |

---

## 2. Target domain model (overview)

```mermaid
erDiagram
  TENANT ||--o{ ORGANIZATION : owns
  ORGANIZATION ||--o{ STATION : operates
  STATION ||--o{ TANK : has
  TANK ||--o{ NOZZLE : feeds
  STATION ||--o{ STATION_DAY : "per business date"
  STATION_DAY ||--o{ TANK_SESSION : contains
  STATION_DAY ||--o{ NOZZLE_SHIFT : contains
  STATION_DAY ||--o{ TENDER : collects
  TANK ||--o{ STOCK_MOVEMENT : ledger
  PARTY ||--o{ PARTY_ROLE : "customer|supplier|transporter|client|staff"
  PARTY ||--o{ CLIENT_ACCOUNT : "B2B fuel account"
  CLIENT_ACCOUNT ||--o{ FUEL_AUTHORISATION : authorises
  CLIENT_ACCOUNT ||--o{ INVOICE : billed
  ORDER ||--o{ TRIP : lifted_by
  TRIP ||--o{ TRIP_LEG : legs
  TRIP ||--o{ DELIVERY : drops
  DELIVERY ||--o| RECEIPT : "station receipt"
  TRIP ||--o| SETTLEMENT : settled_by
  JOURNAL ||--|{ JOURNAL_LINE : "balanced lines"
  LEDGER_ACCOUNT ||--o{ JOURNAL_LINE : posts
  PERIOD ||--o{ JOURNAL : contains
  EXCEPTION }o--|| TENANT : raised_in
  OUTBOX_EVENT }o--|| TENANT : emitted_in
```

---

## 3. Consolidations & key decisions

### 3.1 ADR-DM-01: One `Party` model with roles
- **`Party`** (tenantId, kind: `ORGANIZATION | PERSON`, legal name, trading name, RC/CAC no., TIN, contacts, addresses, KYC docs, status).
- **`PartyRole`** (partyId, role: `CUSTOMER | CLIENT_ACCOUNT_HOLDER | SUPPLIER | TRANSPORTER | INTERNAL_COMPANY | EXTERNAL_STATION_OWNER`, role-specific terms JSON validated by zod).
- Migrates `Customer`, `Client` (company part), `Supplier`, `Transporter`, and `Organization` (INTERNAL → `INTERNAL_COMPANY`; EXTERNAL → `EXTERNAL_STATION_OWNER` + `CUSTOMER`).
- **Balances move to the ledger** (sub-ledger accounts per party: AR, AP, customer deposits, transporter payable/receivable). No stored balance columns. Cached projections are allowed only as read models.
- `ClientAccount` (commercial terms: prepaid/postpaid, credit limit, billing cycle, approval policy, daily caps) is 1:1 with a party in the `CLIENT_ACCOUNT_HOLDER` role; `ClientUser` for multi-user client logins.

### 3.2 Station operations
- New: `StationDay`, `TankSession` (replaces `DippingSession`; holds opening/receipts/closing/book/meter/variance), `TankReading` (dips, with cm, water, temp, computed litres via `TankCalibrationChart`), `NozzleShift` (opening/closing totaliser, attendant), `PriceSegment` (per day/product, from PriceService), `Tender` (method `CASH|POS|TRANSFER|CLIENT_ACCOUNT|VOUCHER|CREDIT_SALE`, amount, evidence, match status, verifiedBy), `SafeDrop`, `Lodgement`, `PosTerminal`.
- **Retire:** `TankDipping`, `DailyStockReport`, `ShiftLog` (absorbed by `NozzleShift`), `DippingClosing`→`TankReading` (type `CLOSING|INTERIM`), `SalesLog`/`SalesPayment`/`SalesPaymentReview`→`TankSession` sales + `Tender` + `StateTransition` history. Keep read-only archived views for history (§8).

### 3.3 Fleet
- `Order` (supplier party, **depotId**, product, qty, unit price, landed-cost components, status derived), `Trip` (was Transport; truck, driver, transporter party, **laneId**, timestamps per state, `settingsSnapshot` JSON), `TripLeg` (now used: origin/destination refs, litres, rate), `Delivery` (type `STATION_RECEIPT|CUSTOMER_DROP|EX_DEPOT_PICKUP`, destination ref, litres despatched/received/returned, POD), `Receipt` (station side, three-way match, attribution snapshot), `LossEvent` (was TransportLossLog), `Settlement` (gross, deductions[], net, status), `TripAdvance`.
- Master data: `Depot`, `Location` (stations, customer sites), `Lane` (origin→destination, distance, standard transit time), `RateCard` (transporter × lane × product × effective dates), `Truck` (+ compartments, capacity, documents), `Driver` (+ documents), `Document` (polymorphic: type, number, issuedAt, expiresAt, file key, verifiedBy).

### 3.4 ADR-DM-03: Internal transfers at landed cost
- A delivery to a station owned by an `INTERNAL_COMPANY` party is an **inventory transfer** (Inventory-in-transit → Station tank inventory) at **landed cost** (product + loading + transport). No revenue, no receivable.
- Deliveries to `EXTERNAL_STATION_OWNER`/`CUSTOMER` are **sales** with AR.
- Optional **management view**: a "transfer price" P&L for fleet performance, computed in reporting with an elimination line in consolidated P&L. It never posts to the legal ledger.
- **Needs owner confirmation**: the current behaviour books internal deliveries as sales (`20` open question Q-04).

### 3.5 Commercial / billing
- `FuelAuthorisation` (lifecycle L14), `Invoice` + `InvoiceLine` (number unique per tenant, tax lines, NRS IRN/QR fields, PDF key), `PaymentAllocation` (payment ↔ invoice), `Statement` (generated document).
- `ClientWalletLedger` is replaced by ledger sub-accounts (customer deposit / AR). The portal shows a projection.

### 3.6 Exceptions & workflow
- `Exception` (type, severity, source ref, owner, SLA due, status, resolution type, resolution postings refs) replaces `Ticket` + `VarianceLog`; `ExceptionEvent` for the timeline.
- `StateTransition` (aggregateType, aggregateId, from, to, actorId, reason, at, metadata) for every lifecycle.

### 3.7 Platform & tenancy
- `TenantEntitlement` (plan, modules, limits, flags, validUntil) replaces `Tenant.activeModules` + `TenantModule` + settings flags.
- `TenantPolicy` (typed, versioned JSON): tolerances, approval limits, measurement mode, SLA defaults, timezone, currency (default **NGN**, **Africa/Lagos**).
- `Device` (enrolled devices, push token, last seen), `Session` (hashed token, deviceId, idle/absolute expiry).

---

## 4. Double-entry ledger (ADR-DM-02)

### 4.1 Tables
- `LedgerAccount` (tenantId, code, name, type `ASSET|LIABILITY|EQUITY|REVENUE|EXPENSE`, subtype, parentId, partyId?, stationId?, bankAccountId?, currency, isControl, isActive)
- `Journal` (tenantId, number, date (business date), periodId, sourceType, sourceId, description, status `POSTED|REVERSED`, reversalOfId?, createdBy, idempotencyKey unique)
- `JournalLine` (journalId, accountId, debit, credit (`numeric(18,2)` ≥ 0, one of them 0), partyId?, stationId?, tripId?, orderId?, productCode?, litres? `numeric(14,3)`, memo)
- **DB constraints:** a deferred constraint trigger ensures Σdebit = Σcredit per journal; lines immutable (no UPDATE/DELETE grants to `opstrack_app`); reversals only.
- `Period` (tenantId, start, end, status `OPEN|SOFT_CLOSED|CLOSED`); a trigger blocks inserts into closed periods.
- `AccountBalance` read model (daily per account and dimension), refreshed by projector.

### 4.2 Default chart of accounts (seeded per tenant, editable)
| Code | Account | Notes |
|---|---|---|
| 1000 | Cash on hand (per station) | sub-accounts per station |
| 1010 | Cash in transit (lodgements pending) | |
| 1100 | Bank accounts (per bank account) | linked to `BankAccount` |
| 1150 | POS settlement receivable (per terminal) | T+1 |
| 1200 | Accounts receivable — customers/clients (control) | sub-ledger by party |
| 1210 | Staff receivables (cash shortages) | by staff party |
| 1220 | Transporter receivables (deductions > fee) | |
| 1300 | Inventory — station tanks (per station/product) | litres as quantity dimension |
| 1310 | Inventory — in transit | |
| 1320 | Inventory at depot (ordered, not lifted) | Q18: every unlifted litre at order cost, paid or not |
| 1400 | Supplier prepayments / deposits | |
| 2000 | Accounts payable — suppliers (control) | |
| 2010 | Transporter payables | |
| 2100 | Customer deposits / wallets (prepaid clients) | |
| 2200 | VAT output · 2210 WHT payable | |
| 3000 | Owner's equity · 3100 Owner drawings | separates "PERSONAL" expenses |
| 4000 | Fuel sales — retail (per product) | |
| 4010 | Fuel sales — wholesale/haulage deliveries | |
| 4100 | Haulage income (if tenant sells transport) | |
| 4900 | Stock gains (positive variances) | |
| 5000 | Cost of fuel sold | |
| 5100 | Transport cost | |
| 5200 | Product losses (variance, transit) | |
| 6000+ | Operating expenses (by category) | generator diesel, salaries, maintenance … |

### 4.3 Posting rules (examples; implemented as pure functions with property tests)

| Event | Debit | Credit |
|---|---|---|
| Supplier order paid (prepayment) | 1400 Supplier prepayment | 1100 Bank |
| Product lifted at depot (trip Loaded) | 1310 Inventory in transit (landed cost) | 1400/2000 Supplier |
| Station receipt reconciled (internal) | 1300 Station inventory | 1310 In transit |
| Transit shortage charged to transporter | 1220/2010 Transporter | 1310 In transit |
| Transit loss company-absorbed | 5200 Product losses | 1310 In transit |
| Customer drop (sale) | 1200 AR + COGS: 5000 | 4010 Sales, 2200 VAT + 1310 In transit |
| Station day approved (per product) | 1000 Cash / 1150 POS / 1100 Bank (transfers) / 1200 AR (client account) / 2100 Deposits (prepaid client) | 4000 Retail sales |
| … and COGS for the day | 5000 COGS | 1300 Station inventory (weighted-average cost) |
| Tank variance written off | 5200 Losses | 1300 Inventory |
| Cash shortage → staff receivable | 1210 Staff receivable | 1000 Cash on hand |
| Lodgement made / cleared | 1010 Cash in transit → 1100 Bank | 1000 Cash → 1010 |
| Trip settled | 5100 Transport cost (or 1310 capitalised to inventory, per policy) | 2010 Transporter payable |
| Transporter paid | 2010 Transporter payable | 1100 Bank |
| Expense approved & paid | 6xxx Expense | 1100 Bank / 1000 Cash |
| Prepaid client top-up (Paystack/DVA) | 1100 Bank (Paystack clearing) | 2100 Customer deposits |
| Invoice payment | 1100 Bank | 1200 AR |

**Inventory costing:** weighted-average cost per station tank/product (recomputed on each receipt), stored on `StockMovement.unitCost`. This replaces "latest earlier delivery cost" and the **hard-coded 92% fallback** (`lib/station/pnl.ts:115-129`).

### 4.4 Stock ledger
- `StockMovement` (tenantId, tankId, type `OPENING|RECEIPT|SALE|TRANSFER_OUT|TRANSFER_IN|ADJUSTMENT_GAIN|ADJUSTMENT_LOSS|RETURN|REVERSAL`, litres `numeric(14,3)` signed, unitCost, businessDate, sourceType/Id, journalId?), **append-only**.
- Book stock = Σ movements (materialised daily per tank). `tank.currentLiters` becomes a projection, never written by request code.
- Invariant tests (`16` INV-*): Σ litres across a trip conserve; book − dip = variance; no movement without a source.

---

## 5. Money, quantity & time types

| Kind | DB type | TS type | Rules |
|---|---|---|---|
| Amounts (₦) | `numeric(18,2)` | `Money` (decimal.js) | Never `number`; zod `zMoney` accepts string/number → Decimal; rounding half-even at line level |
| Unit prices | `numeric(18,4)` | `Money` | Price × litres rounded at line total |
| Litres | `numeric(14,3)` | `Quantity` | Temperature-corrected optional `litres15` |
| Percent/tolerance | `numeric(7,4)` | `Decimal` | |
| Timestamps | `timestamptz` | `Date` (UTC) | |
| Business date | `date` | `BusinessDate` (string `YYYY-MM-DD`) | computed in station/tenant tz (default `Africa/Lagos`) at write; only `lib/shared/time.ts` computes it |

`Decimal(12,2)` columns are widened to `(18,2)` during migration (expand-safe).

---

## 6. Read models & reporting tables

| Read model | Grain | Feeds |
|---|---|---|
| `kpi_station_day` | station × business date × product | Command Center, briefs, league tables |
| `kpi_tenant_day` | tenant × date | exec overview |
| `tank_stock_daily` | tank × date | days-of-cover, forecast |
| `order_pnl_snapshot` | order (on change) | fleet P&L without loading everything |
| `trip_settlement_view` | trip | transporter statements |
| `ar_ageing` / `ap_ageing` | party × bucket | collections |
| `exception_stats` | type × station × week | risk radar |
| `ai_facts_daily` | tenant × date (JSON facts) | Morning Brief (pre-computed facts only, `12`) |

Projectors are idempotent, rebuildable from source (`npm run rebuild:read-models --tenant X`).

---

## 7. Indexing, partitioning, retention

- **Every tenant table:** leading `tenantId` in composite indexes that match the access path (e.g., `(tenantId, stationId, businessDate DESC)`, `(tenantId, status, createdAt DESC)`); `UNIQUE (tenantId, id)` to support composite FKs.
- **Partial unique indexes** for invariants: one `Open` `TankSession` per tank; one `StationDay` per (station, businessDate); one unsettled settlement per trip; `UNIQUE (tenantId, provider, reference)` for payments and webhook events.
- **Missing today:** `Session(userType,userId)`, `Session(tenantId)`, `PasswordResetToken(userType,userId)`, trigram index on `ActivityLog.action` (or a typed `action` enum + btree).
- **Partitioning** (monthly, declarative): `journal_lines`, `stock_movements`, `activity_logs`/`audit_events`, `outbox_events`, `notification_deliveries`, `ai_interactions`. Add when a table exceeds ~20M rows or vacuum shows strain (`14`).
- **Retention jobs** per `10` §4.

---

## 8. Migration plan (schema + data)

**Step 0: Baseline** (`15` §7): squash to `0000_baseline` from live prod; `migrate resolve --applied`; CI drift gate.

**Step 1: Expand (Phase 1)**
- Add new tables (ledger, periods, outbox, state transitions, entitlements, policies, devices, parties, master data), new nullable columns (`tenantId` on `DippingClosing`, business dates, widened decimals), unique keys, and composite tenant uniques.
- Backfill `tenantId` on `DippingClosing` from its session.
- Seed CoA per tenant; open the current period.

**Step 2: Dual-write / backfill (Phase 2)**
- New services write the new model **and** the legacy shape where the old UI still reads it (temporary adapters), behind per-tenant flags.
- **Historic money backfill** into the ledger (per tenant, in the worker, resumable):
  1. Opening balances as at a cut-over date, from verified reports (AR per customer, AP per supplier/transporter, bank balances, stock per tank at last approved dip).
  2. From cut-over onwards, journals generated from events.
  3. Historic detail before cut-over stays queryable in **archived legacy tables** (read-only views). It is not replayed into the ledger unless finance requests it, because replaying drifted data would import the errors.
- **Transporter fees:** recompute gross/deductions/net per trip with the new single formula; compare with stored `netTransportFeePaid` and payments; produce a **variance report** for finance sign-off before opening balances are struck.
- **Counterparties:** merge Customer/Client/Organization/Supplier/Transporter into Party with a dedupe assistant (name/TIN/phone similarity; 🤖 suggestions; human confirms).
- **Free text → references:** cluster `sourceDepot`/`destination` strings into `Depot`/`Location` candidates (🤖 assisted), confirm, link.

**Step 3: Switch reads** per module once diff reports are clean for N days.

**Step 4: Contract.** Drop legacy write paths, then (after a full release) drop the legacy columns/tables, keeping archive exports.

**Safety rules:** every data migration is a worker job with a dry-run mode, a per-tenant checkpoint, idempotency, and a before/after reconciliation report stored in object storage.

---

## 9. AI-related tables (see `12`)
`AiInteraction` (who, surface, model, tokens, cost, latency, tools used, outcome), `AiInsight` (brief/radar items with facts JSON and links), `DocumentExtraction` (file key, doc type, fields JSON + confidences, status, linked record), `AiProposal` (type, payload, status per L19, decidedBy), `AiFeedback` (thumbs, reason), `AiEvalRun` (offline eval results). All tenant-scoped with retention per `10` §4.

---

## 10. Data quality & invariants (continuous checks)

A nightly **integrity job** per tenant writes `integrity_findings` and alerts (P2) when:
- a journal is unbalanced (should be impossible: constraint);
- book stock ≠ Σ movements projection;
- a trip volume invariant is broken;
- a delivery is received with no receipt/POD;
- AR control ≠ Σ party sub-ledgers;
- orphan records exist (e.g., tender without day);
- cross-tenant FK mismatches exist (should be impossible after composite FKs).
