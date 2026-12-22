# 23 — Fully Self-Serve Tenant Lifecycle & Billing on **Yusr**

> **Status:** Draft v1 · Replaces "platform admin records a deal by hand" (`TenantSubscription.recordedById`) and every Paystack flow.
> **Gateway:** [Yusr](https://docs.yusr.ng): Nigerian payments API, bank transfer + card, signed webhooks, settlement at source, **amounts in kobo (integers)**, `Idempotency-Key` on every POST, unique `reference` per account and mode, hosted checkout (`checkout_url`), realtime + polling. **No saved cards or recurring charges**, so renewals are **invoice-and-pay** (with wallet pre-funding to make it feel automatic).
> **Principle:** a fuel business can go **from landing page to paid, configured workspace without talking to anyone**. They can upgrade, add stations, pay, recover from non-payment, export and leave the same way. Staff only handle exceptions, from the console (`22`).

---

## 1. Lifecycle (L1 v2)

```mermaid
stateDiagram-v2
  [*] --> PENDING_VERIFICATION: sign up (app.)
  PENDING_VERIFICATION --> TRIALING: email verified + workspace created
  TRIALING --> ACTIVE: first invoice paid
  TRIALING --> TRIAL_EXPIRED: trial ends unpaid
  TRIAL_EXPIRED --> ACTIVE: pay
  TRIAL_EXPIRED --> CANCELLED: 30 days, no payment
  ACTIVE --> PAST_DUE: renewal invoice unpaid at period end
  PAST_DUE --> ACTIVE: paid
  PAST_DUE --> SUSPENDED: grace (7 days) over
  SUSPENDED --> ACTIVE: paid (auto-reactivate)
  SUSPENDED --> CANCELLED: 60 days
  ACTIVE --> CANCELLED: owner cancels (effective period end)
  CANCELLED --> ACTIVE: resubscribe within retention
  CANCELLED --> PENDING_DELETION: retention ends (90 days) or owner requests deletion
  PENDING_DELETION --> DELETED: 30-day cooling-off, export offered
  ACTIVE --> LOCKED: staff action (fraud/abuse), console only
  LOCKED --> ACTIVE: staff unlock (four-eyes)
```

| State | Access | Banner / comms |
|---|---|---|
| TRIALING | Full (plan limits of the trial) | Day 0 welcome, day T-7/T-3/T-1 reminders, in-app countdown |
| TRIAL_EXPIRED | **Read-only**, plus billing and export | "Choose a plan to continue"; reminders on day +1, +7, +21 |
| ACTIVE | Full | Renewal invoice at T-7; reminders at T-3 and T-1 |
| PAST_DUE | Full, with a persistent banner | Day 0, +2, +5 by email, WhatsApp and in-app |
| SUSPENDED | **Read-only.** Field capture is allowed for 48 h with a warning, so a forecourt never stops (P-rule "never block operations") | Daily for 7 days, then weekly |
| CANCELLED | Billing + export only | Win-back at +7 and +30 |
| PENDING_DELETION | Export only | T-7 and T-1 deletion warnings |
| LOCKED | No access (support contact page) | Staff-written message |

Mapping to today's `TenantStatus` (ACTIVE/SUSPENDED/ARCHIVED): migrate to the new enum, mapping ARCHIVED to CANCELLED. Today's trial fields stay as they are.

## 2. Plans, entitlements & pricing

| Concept | Design |
|---|---|
| **Plan** (versioned) | `code`, `name`, modules (STATION/FLEET), included units (stations, trucks, users, AI credits, storage GB), features (flags), price per interval (monthly / quarterly / annual with discount) in **kobo** |
| **Add-ons** | Extra station, extra truck, extra 1,000 AI credits, client portal, WhatsApp pack; quantity-based |
| **Entitlements** | Computed from plan + add-ons + overrides; cached in Redis; enforced in guards (TEN-001) and **UI-gated with an upsell** |
| **Price changes** | New plan version; existing subscribers keep their price until the next renewal plus a 30-day notice (comms) |
| **Coupons** | Percentage/fixed, duration (once / N periods / forever), max redemptions, expiry |
| **Tax** | VAT 7.5% line on invoices (configurable); invoice numbering per platform `OT-2027-000123` |

Prices are set in the console. The plan names and prices themselves are an owner decision (D-04 in `24`).

## 3. Self-serve journeys

### 3.1 Sign-up → trial → paid (zero touch)
1. `opstrack.ng` → **Start free trial** → `app./signup`: company name, your name, email, phone, password (or Google). Captcha + rate limit + disposable-email block (SEC-016).
2. Email OTP / magic link verifies the address. Phone verification by WhatsApp OTP is optional.
3. **Workspace wizard:** choose a slug (live availability check, reserved list `22` §1), modules (Station/Fleet), business type, number of stations/trucks, then a **suggested plan**.
4. Trial starts (14 days, configurable) and redirects to `{slug}.opstrack.ng` with the cross-host hand-off. The **onboarding checklist** (PLAT-003) appears: add stations, tanks, pumps, prices, invite staff, import Excel, connect a bank account.
5. Any time: **Billing → Choose plan** → summary (proration, VAT, coupon) → **Pay**:
   - OpsTrack creates an **invoice** (DRAFT → OPEN) and a **Yusr transaction**: `amount` = total in kobo, `reference = inv_<invoiceId>_<attempt>`, `customer` = billing contact, `expires_in` = 86400 for self-serve (24 h) or 259200 for renewal invoices (72 h), `metadata = {tenantId, invoiceId, kind:"subscription"}`, `Idempotency-Key = pay-<invoiceId>-<attempt>`.
   - The payer chooses **hosted checkout** (`checkout_url`: transfer or card) or **in-app transfer details** (`payment.account_number`/`bank_name`/`account_name`/`payment.amount` with countdown + realtime status via a Yusr client token).
6. **Webhook** `transaction.paid` or `transaction.overpaid` (verified, deduplicated, processed in the worker) → invoice PAID → subscription ACTIVE → entitlements refreshed → receipt by email + in-app → console MRR updated.

### 3.2 Renewal (invoice-and-pay, no stored cards)
- At **T-7**, the worker generates the renewal invoice and a Yusr transaction (72 h expiry). It is re-issued automatically on expiry (new reference `_<attempt+1>`) until the period end.
- **Wallet / prepaid credit:** tenants can top up an **OpsTrack credit balance** through Yusr at any time. At renewal the invoice is **auto-settled from credit** when the balance covers it, which is the closest thing to auto-debit. Overpayments (`overpaid`) and late payments (`late_payment`, accepted) go to credit, never lost.
- Unpaid at the period end → PAST_DUE (grace 7 days) → SUSPENDED. Payment at any point → immediate reactivation (webhook-driven, no staff).

### 3.3 Change plan / add-ons
- **Upgrade:** immediate. Prorated charge for the remaining days goes on a one-off invoice; the new entitlements apply once it's paid (or immediately for payers with credit).
- **Downgrade:** at the period end. Usage above the new limits is blocked with a guided "reduce stations/users first" flow.
- **Add-on quantity** (e.g. +2 stations): prorated, same as upgrade.

### 3.4 Cancellation, export, deletion
- The owner cancels in **Billing → Cancel**: a reason survey, a save offer (coupon/pause, optional), and the cancellation takes effect at the period end.
- **Export:** a full workspace export (CSV/XLSX per entity + PDFs + attachments manifest) runs as a job and is emailed as a signed link (TEN-004).
- **Delete my workspace:** step-up auth + typed confirmation → PENDING_DELETION (30 days) → hard delete of tenant data, keeping the legally retained invoices (FIRS/NRS retention) as anonymised records.

### 3.5 Payment edge cases (Yusr statuses)

| Yusr status / event | OpsTrack action |
|---|---|
| `transaction.paid` | Invoice PAID; activate/extend; receipt |
| `transaction.overpaid` | Invoice PAID; excess to tenant credit (if Yusr setting = accept) |
| `transaction.underpaid` | Invoice PARTIALLY_PAID; show the remaining amount and the same account until expiry |
| `transaction.expired` | Re-issue a new transaction (attempt + 1) while the invoice is open |
| `transaction.late_payment` | If accepted: apply to the invoice or credit; console exception item for review |
| `transaction.reversed` | Reverse the application; invoice back to OPEN; flag in console |
| `transaction.cancelled` | No-op (we cancelled it when re-issuing) |
| `settlement.completed` | Store the settlement statement; reconcile fees/net against invoices (console Billing → Settlements) |

Out-of-order events: always compare the payload `status` and `updated_at` with what is stored. When in doubt, `GET /v1/transactions/{id}`.

## 4. Integration design

```mermaid
sequenceDiagram
  participant B as Browser (app./tenant)
  participant W as web
  participant Y as Yusr API
  participant WH as /api/webhooks/yusr (api.)
  participant Q as worker (BullMQ)
  participant DB as Postgres
  B->>W: Pay invoice INV-123
  W->>DB: invoice OPEN, payment_attempt #n (PENDING)
  W->>Y: POST /v1/transactions (Idempotency-Key, reference inv_..._n)
  Y-->>W: txn (checkout_url, payment details)
  W-->>B: redirect to checkout_url / render account details
  Y->>WH: transaction.paid (X-Yusr-Signature, timestamp)
  WH->>WH: verify HMAC on RAW body, |now-ts|<=300s
  WH->>DB: insert webhook_event (provider,eventId UNIQUE) → 200 fast
  WH->>Q: enqueue process-yusr-event
  Q->>DB: tx: apply payment, invoice PAID, subscription ACTIVE, ledger entries, outbox
  Q-->>B: realtime/SSE: paid ✓ (or Yusr realtime directly)
```

**Code modules** (bounded context `billing`, `08`):
- `lib/payments/yusr/client.ts`: thin typed fetch client (or `@yusr/node` once vetted): create/retrieve/cancel transaction, client token, settlements, events. Always sends `Idempotency-Key`. Retries 429/5xx with backoff. Timeouts.
- `lib/payments/yusr/webhook.ts`: `verifyYusrWebhook(raw, sigHeader, tsHeader, secret)`, constant-time, multiple `v1=` values, 300 s tolerance, **tested with the official test vector**.
- `lib/billing/*`: plans, pricing, proration, invoice builder (kobo integers end to end), subscription state machine, dunning scheduler, credit ledger.
- `app/api/webhooks/yusr/route.ts`: raw body, verify, store, enqueue, return 200 within 10 s.
- Worker jobs: `billing.generateRenewals` (daily 06:00 WAT), `billing.reissueExpired`, `billing.dunning`, `billing.transitionStates` (daily), `billing.reconcileSettlements`.

**Data model** (new, platform-scoped, not tenant-scoped):
`plan`, `plan_version`, `addon`, `subscription`(tenantId, planVersionId, status, currentPeriodStart/End, cancelAtPeriodEnd), `subscription_item`(addon, qty), `coupon`, `coupon_redemption`, `billing_invoice`(number, tenantId, status DRAFT/OPEN/PARTIALLY_PAID/PAID/VOID/UNCOLLECTIBLE, subtotal/vat/total **BigInt kobo**, due_at, period), `billing_invoice_line`, `payment_attempt`(invoiceId, attempt, provider, provider_txn_id, reference UNIQUE, status, amount, checkout_url, expires_at), `payment`(applied amounts), `tenant_credit_ledger`(append-only), `webhook_event`(provider, event_id UNIQUE, type, payload, received_at, processed_at, error), `provider_settlement`.
The legacy `TenantSubscription` becomes read-only history; migration creates `subscription` rows from the active records.

**Env** (add to `15` §5): `YUSR_SECRET_KEY` (sk_live_/sk_test_), `YUSR_WEBHOOK_SECRET` (whsec_), `YUSR_SETTLEMENT_ACCOUNT` (sba_), `YUSR_API_BASE` (default `https://api.yusr.ng`), `BILLING_TRIAL_DAYS`, `BILLING_GRACE_DAYS`, `BILLING_VAT_BPS` (750).

## 5. Tenant-side collections (B2B clients paying a tenant)
Client wallet top-ups and invoice payments today go through **one platform Paystack account** (risk R-12). With Yusr:
- **Recommended (D-05): bring-your-own Yusr account per tenant.** The tenant connects its own Yusr secret key and webhook secret in **Settings → Payments**, stored **encrypted** (AES-GCM with a KMS-style master key from env) and never shown again. Money settles **directly to the tenant's bank**. OpsTrack never holds client funds. Each tenant webhook URL is `https://api.<domain>/api/webhooks/yusr/t/<tenantWebhookId>`.
- Alternative: one OpsTrack Yusr account with Yusr **split payments**. This doesn't scale: splits are configured by Yusr support, max 4 recipients, and OpsTrack would be collecting money for others (licensing).
- Paystack code is removed after migration (`lib/paystack.ts`, `/api/webhooks/paystack`, `/api/tenant/paystack/*`). The bank list comes from `GET /v1/banks` (or a static NIBSS list).

## 6. Security & correctness checklist
- Integers in **kobo** everywhere in billing (BigInt/`Int` columns). No floats. Display through `lib/format`.
- Every POST to Yusr carries a deterministic `Idempotency-Key`. Every `reference` is unique (`inv_<id>_<attempt>`, `cr_<tenant>_<ulid>`).
- Webhooks: raw body, HMAC verify, 300 s tolerance, dedupe on `event_id`, ack < 10 s, process async, idempotent business action ("mark invoice X paid", not "add N").
- The amount check compares `amount_received` with the invoice open amount. A currency other than NGN is rejected.
- Secret keys live only on the server. Live keys are optionally IP-allowlisted in Yusr (the VPS public IP).
- Test mode in staging; live only in prod. Separate webhook secrets per mode.
- The console shows Yusr key **status** (set/rotated at), never values.

## 7. Backlog additions (rows in `19` §13)
**BIL-001..016**: Yusr client + webhook verifier (test vector), webhook ingestion/dedupe, billing schema + migration from TenantSubscription, plans/versions/add-ons/coupons, entitlements v2, invoice builder (kobo, VAT, numbering, PDF via Gotenberg), checkout flow (hosted + in-app details + realtime), renewal/reissue/dunning jobs, credit wallet, plan change + proration, cancellation/export/deletion, lifecycle state machine + read-only enforcement, comms templates for each lifecycle event, console billing ops, settlement reconciliation, tenant BYO Yusr for client collections + Paystack removal.
**SS-001..006**: signup v2 (captcha, disposable-email block, OTP), workspace wizard (slug check, suggested plan), cross-host hand-off, onboarding checklist, in-app upgrade prompts at limits, self-serve billing pages.

Sources: [Yusr docs](https://docs.yusr.ng) · [Transactions](https://docs.yusr.ng/transactions) · [Webhooks](https://docs.yusr.ng/webhooks) · [Settlements](https://docs.yusr.ng/settlements) · [Split payments](https://docs.yusr.ng/split-payments) · [Hosted checkout](https://docs.yusr.ng/hosted-checkout)
