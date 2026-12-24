# 05 — User Stories (redone, per persona and epic)

> **Status:** Draft v1 · **Depends on:** `02` personas (PA-1, EX-1..3, ST-1..3, FL-1..4, CL-1..3), `06` lifecycles, `07` workflows · **Feeds:** `19` backlog (stories map to backlog items by ID)
>
> **Format:** `US-<epic>.<n>` · *As a ⟨persona⟩, I want ⟨capability⟩ so that ⟨outcome⟩* · acceptance criteria (AC) · **Pri** (Must/Should/Could) · **Ph** (roadmap phase from `18`: 0 = stabilise, 1 = foundation, 2 = core workflows, 3 = AI & channels, 4 = disruptive bets).
> Stories marked ★ are **north-star stories**: they directly move a north-star metric from `02` §2.
> Every story implicitly inherits the **global AC** below.

## Global acceptance criteria (apply to every story)
1. **Tenant-safe:** data is only visible and changeable within the actor's tenant and scope (org/station). Covered by the isolation test suite.
2. **Authorised:** the server checks the action's permission key. SoD rules apply where stated.
3. **Audited:** every state change writes an audit record with actor, before/after and reason (where required) **in the same transaction**.
4. **Idempotent:** mutating commands accept an `Idempotency-Key`; a replay returns the original result.
5. **Accessible:** WCAG 2.2 AA (keyboard, focus, labels, contrast, 24×24 targets), no information by colour alone.
6. **Localised:** strings from catalogues; ₦ and dates formatted for the user's locale; business dates in the tenant/station timezone.
7. **Observable:** errors carry a `requestId` shown to the user; no internal error text leaks.
8. **Mobile-ready:** usable at 360 px width; capture flows work offline where stated.

---

## E1 — Platform & tenant lifecycle (PA-1)

| ID | Story | Key AC | Pri | Ph |
|---|---|---|:-:|:-:|
| US-1.1 | As **PA-1**, I want to provision a tenant from a demo lead in one step so that onboarding takes minutes. | Lead data prefills the form; slug checked against reserved/blocked list; default policies, roles and INTERNAL org created; owner gets a one-time activation link (no emailed password); lead marked CONVERTED with tenant link | Must | 1 |
| US-1.2 | As **PA-1**, I want trials, grace periods and suspensions handled automatically so that I don't police billing by hand. | Worker job moves Trial→Expired→(payment)→Active, Active→PastDue→Suspended per plan policy; notifications at T-7/T-3/T0/T+3; recording a payment reactivates immediately | Must | 1 |
| US-1.3 | As **PA-1**, I want a tenant health view (last activity, days submitted on time, errors, storage, AI spend) so that I can spot churn early. | Sortable table + detail; AI health narrative weekly (AP-1); export CSV | Should | 3 |
| US-1.4 | As **PA-1**, I want time-boxed, audited "view as tenant" so that I can support customers without asking for passwords. | Reason required; 30 min; read-only by default; banner visible; tenant owner notified; all actions tagged `impersonating` | Should | 2 |
| US-1.5 | As **PA-1**, I want to suspend/offboard platform staff so that departed staff lose access. | Sessions revoked; cannot target super admin unless actor is super admin | Must | 0 |
| US-1.6 | As **PA-1**, I want feature flags and entitlements (modules, limits, AI, API access) per plan and per tenant so that packaging is configurable. | Single `TenantEntitlement` source; enforced in API guards (not only pages); limit checks race-safe | Must | 1 |
| US-1.7 | As **EX-1 (owner)**, I want to export all my tenant's data and request deletion so that I control my data (NDPA). | Async export (CSV/JSON + files) with signed link; deletion after a 30-day grace; confirmation emails | Should | 2 |

## E2 — Identity, access & devices (all)

| ID | Story | Key AC | Pri | Ph |
|---|---|---|:-:|:-:|
| US-2.1 | As **any user**, I want password reset that can't be brute-forced so that my account is safe. | Limiter keyed by account; max 5 attempts per code; generic responses; platform users use link-only reset | Must | 0 |
| US-2.2 | As **EX-1/EX-2/PA-1**, I want TOTP 2FA (mandatory for my role) and step-up for sensitive actions so that money actions are protected. | Enrol with QR + recovery codes; step-up for bank-account change, approvals above limit, permission grants, full exports | Must | 1 |
| US-2.3 | As **ST-1**, I want to enrol a shared station phone as a kiosk where staff switch with a PIN so that attendants don't share passwords. | Device enrolment by manager; 4–6 digit PIN per user per device; rate-limited; auto-lock after inactivity; push tokens bound to the device's current user | Must | 2 |
| US-2.4 | As **EX-1**, I want roles that separate submit, verify, approve and pay so that no single person controls a cash cycle. | Catalogue v2 keys; SoD enforced server-side; UI hides but server rejects (403 with reason) | Must | 0/1 |
| US-2.5 | As **EX-1**, I want approval limits per role (₦) so that large expenses and write-offs escalate. | Configurable thresholds; escalation to next level; owner bypass still audited | Must | 2 |
| US-2.6 | As **admin**, I want to see users whose permissions differ from their role template so that I can re-apply deliberately (copy-at-assignment stays). | "Role drift" report; one-click re-apply with diff preview | Could | 2 |
| US-2.7 | As **admin**, I want to offboard a staff member in one action so that access, devices and open work are cleaned up. | Revoke sessions/devices/push tokens; reassign open approvals/exceptions; keep authored records | Must | 1 |
| US-2.8 | As **any user**, I want to see and revoke my active sessions/devices so that I can respond to a lost phone. | List with device, last seen, location (coarse); "log out everywhere" | Should | 1 |

## E3 — Station Day & reconciliation (ST-1, ST-2, ST-3) ★

| ID | Story | Key AC | Pri | Ph |
|---|---|---|:-:|:-:|
| US-3.1 ★ | As **ST-1**, I want to open the station day with opening dips (and meter readings) for all tanks in one flow so that the day starts consistently. | One screen per station; expected opening shown; variance beyond tolerance needs a reason; server price snapshot per product; works offline | Must | 2 |
| US-3.2 ★ | As **ST-3**, I want to record my nozzle's opening and closing totaliser reading (optionally with a photo) so that my sales are measured by meter. | Reading ≥ previous (or reset flow with reason); photo optional per policy; assigned nozzle only | Must | 2 |
| US-3.3 ★ | As **ST-1**, I want to close the day and see book vs dip vs meter variance per tank before submitting so that losses are caught the same day. | Variance litres and %; colour+icon+text status; over-tolerance creates an exception automatically; AI Day Close Assistant hints (AU-2) | Must | 2 |
| US-3.4 ★ | As **ST-2**, I want to enter all tenders (cash, POS, transfer, client account, credit sale) against expected sales so that short/over is visible before I submit. | Expected = Σ(meter litres × server price); tenders by method; short/over shown live; can't submit without explanation when beyond tolerance | Must | 2 |
| US-3.5 | As **EX-3/reviewer**, I want a reconciliation board per station-day with bulk verify so that review takes minutes, not hours. | Items auto-matched (OCR/bank feed) shown green; bulk verify selected; exceptions queue; SoD enforced (reviewer ≠ submitter) | Must | 2 |
| US-3.6 | As **reviewer**, I want to return a day for fixes with a reason so that the station corrects data without me editing it. | Status ReturnedForFix; reason visible to station; resubmission diff highlighted | Must | 2 |
| US-3.7 | As **EX-1**, I want approved days to lock, and corrections to happen only via reopen + reversal so that history can't be rewritten silently. | Reopen = owner/finance with reason; reversal journals; immutable audit | Must | 2 |
| US-3.8 | As **ST-1**, I want operations to continue while yesterday is awaiting review so that review delays don't stop sales or truck discharge. | Next day opens if previous ≥ Submitted; discharge allowed during an open session | Must | 2 |
| US-3.9 | As **ST-1**, I want shift handover between supervisors (cash count + open issues) so that accountability transfers cleanly. | Handover record; both parties confirm; cash difference flagged | Should | 2 |
| US-3.10 | As **ST-1**, I want tank calibration (strapping) charts so that I enter dip **cm** and the app computes litres. | Chart per tank (upload CSV); cm→L interpolation; optional water dip & temperature → VCF to 15 °C | Should | 2 |
| US-3.11 | As **ST-1**, I want to log litre tests/calibration per nozzle so that I can prove compliance and detect under-dispensing. | Test volume vs measured; deviation; certificate photo; due-date alerts | Should | 3 |

## E4 — Cash, lodgement & bank reconciliation (ST-2, EX-2)

| ID | Story | Key AC | Pri | Ph |
|---|---|---|:-:|:-:|
| US-4.1 | As **ST-2**, I want to record safe drops and bank lodgements with teller/slip photo so that cash-in-hand is tracked to the bank. | Cash-in-hand balance per station; lodgement OCR prefill (AU-1); variance to bank credit flagged | Must | 2 |
| US-4.2 ★ | As **ST-2**, I want to photograph a POS slip or transfer screenshot and have amount, date, RRN, terminal and bank prefilled so that capture is fast and accurate. | Per-field confidence; user confirms; duplicate RRN/reference blocked across the tenant | Must | 3 |
| US-4.3 ★ | As **EX-2**, I want to import bank statements (CSV/PDF/MT940) and auto-match to lodgements, POS settlements and transfers so that reconciliation is automatic. | Match rules (amount ± tolerance, date window, reference); suggested matches with confidence; unmatched queue; T+1 POS lag handled | Must | 3 |
| US-4.4 | As **EX-2**, I want cash shortages to create staff receivables automatically so that shortages are recovered, not hidden as "debt sales". | Day approval with Short → exception → resolution `STAFF_RECEIVABLE` posts a receivable to the named staff | Must | 2 |
| US-4.5 | As **EX-2**, I want a POS terminal register (terminal ID, bank, station, settlement account) so that settlements reconcile per terminal. | Terminal master data; settlements grouped per terminal/day | Should | 3 |

## E5 — Product receipt & inventory (ST-1, EX-3, FL-1)

| ID | Story | Key AC | Pri | Ph |
|---|---|---|:-:|:-:|
| US-5.1 ★ | As **ST-1**, I want to receive a truck with arrival checks (seals, plate, driver, photos, GPS) and before/after dips so that every receipt is evidenced. | Expected litres from waybill/trip; checks list; photos to private storage; works offline | Must | 2 |
| US-5.2 ★ | As **EX-3**, I want a three-way match (loading ticket ↔ waybill ↔ discharge) with product tolerance so that only real shortages are charged. | Tolerance per product (e.g., PMS 0.3%); Disputed if over; attribution per supplier policy snapshotted | Must | 2 |
| US-5.3 | As **ST-1**, I want to discharge into a tank while its session is open so that I don't keep trucks waiting (demurrage). | Receipt litres attributed to the open session; variance math includes receipts | Must | 2 |
| US-5.4 | As **EX-3**, I want a perpetual (book) stock per tank and a stock ledger so that I know where every litre went. | Book = opening + receipts − meter sales ± adjustments; ledger immutable; negative book stock raises exception (no clamping) | Must | 2 |
| US-5.5 | As **EX-3**, I want days-of-cover and reorder suggestions per tank so that stations don't run dry or overstock. | Forecast in worker (weekday seasonality); suggestion explains basis (AX-4); create PO proposal | Should | 3 |
| US-5.6 | As **EX-1**, I want inter-station transfers recorded properly so that stock moves don't look like losses. | Transfer out/in pair; in-transit state; variance on receipt | Could | 2 |

## E6 — Pricing (EX-1, ST-1)

| ID | Story | Key AC | Pri | Ph |
|---|---|---|:-:|:-:|
| US-6.1 ★ | As **EX-1**, I want to propose a price change for many stations with an effective time and approval so that price changes are controlled. | Single PriceService; maker-checker; deviation limit (±X%) auto-approve rule; scheduled time; no back-dating beyond window | Must | 2 |
| US-6.2 | As **ST-1**, I want to be notified (push/WhatsApp) before a price becomes effective and have the app prompt an interim meter/dip reading so that litres before and after are priced correctly. | Prompt at effective time; automatic interim closing; acknowledgement tracked | Must | 2 |
| US-6.3 | As **EX-1**, I want price history and margin impact per station so that I see the effect of price decisions. | Chart + table; simulator (AX-5) | Should | 3 |
| US-6.4 | As **EX-1**, I want competitor/market price capture (manual or from field photos) so that pricing is informed. | Price board entries per locality; staleness indicator | Could | 4 |

## E7 — Exceptions (EX-3, ST-1, EX-2)

| ID | Story | Key AC | Pri | Ph |
|---|---|---|:-:|:-:|
| US-7.1 ★ | As **EX-3**, I want one exceptions inbox (variances, shortages, cash gaps, losses, faults, document expiries, AI signals) with owner, severity and SLA so that nothing slips. | Filters; SLA timers; escalation job; resolution types post the right ledger/stock entries; verifier ≠ resolver | Must | 2 |
| US-7.2 | As **EX-3**, I want an "Explain" button on an exception that lists likely causes with evidence so that investigation is faster. | AX-3; hypotheses ranked with links; feedback (helpful/not) captured | Should | 3 |
| US-7.3 | As **ST-3**, I want to report an incident by typing or voice-note in Pidgin/Hausa so that reporting is easy. | AU-3 structured ticket draft; I confirm; offline queue | Should | 3 |
| US-7.4 | As **ST-1**, I want equipment faults to track repair to closure and return the pump to service so that pump status is accurate. | Fault → repair → verified → pump ACTIVE | Should | 2 |

## E8 — Procurement & dispatch (FL-2, FL-1)

| ID | Story | Key AC | Pri | Ph |
|---|---|---|:-:|:-:|
| US-8.1 | As **FL-2**, I want to create a supplier order from master data (supplier, depot, product, price, qty) with approval above a limit so that procurement is controlled. | Depot is a reference (not free text); approval rule; price/qty locked after confirm; amendments audited | Must | 2 |
| US-8.2 ★ | As **FL-1**, I want a dispatch board showing orders to lift and trucks available (capacity, docs valid, not on a trip) so that I assign the right truck fast. | Server enforces capacity, double-booking and doc validity; suggestions ranked (AU-7) | Must | 2 |
| US-8.3 | As **FL-1**, I want order status to update itself from trips (Lifting/In transit/Delivered/Settled) so that I never click status buttons. | Derived status; no manual status edits | Must | 2 |
| US-8.4 | As **FL-2**, I want depot stock (paid, not lifted) and stock-in-transit balances so that I know my exposure. | Ledger-backed balances; ageing of unlifted product | Should | 2 |
| US-8.5 | As **FL-1**, I want routes/lanes as master data (origin depot → destination) with standard rates so that pricing and lane analytics work. | Lane table; rate cards per transporter; analytics per lane | Should | 2 |

## E9 — Trip execution (FL-3, FL-1)

| ID | Story | Key AC | Pri | Ph |
|---|---|---|:-:|:-:|
| US-9.1 ★ | As **FL-3 (driver)**, I want a trip card on WhatsApp or a light app with check-in buttons (at depot, loaded, departed, arrived) so that dispatch knows where I am without calls. | Location captured; timestamps per state; works on low-end Android / WhatsApp; offline queue | Should | 3 |
| US-9.2 | As **FL-3**, I want to capture the loading ticket, seal numbers and photos at the depot so that the load is evidenced. | OCR of loading ticket (AU-1); seals per compartment | Should | 3 |
| US-9.3 | As **FL-3**, I want to collect a proof of delivery (photo, signature, receiver name) so that disputes are rare. | POD attached to delivery; receiver gets SMS/WhatsApp copy | Should | 3 |
| US-9.4 | As **FL-1**, I want trip advances (diesel, tolls, feeding, union levies) recorded and settled per trip so that driver cash is controlled. | Advance → expense lines with receipts → settlement; balance due from/to driver | Should | 3 |
| US-9.5 | As **FL-1**, I want incidents (breakdown, accident, robbery, diversion) logged with evidence so that losses are classified. | Incident state; loss attribution; insurance claim tracking | Must | 2 |
| US-9.6 | As **FL-1**, I want turnaround, demurrage and utilisation metrics per truck/transporter/lane so that I can improve fleet productivity. | From state timestamps; dashboards; outlier alerts | Should | 3 |

## E10 — Settlement & partners (FL-4, EX-2)

| ID | Story | Key AC | Pri | Ph |
|---|---|---|:-:|:-:|
| US-10.1 ★ | As **EX-2**, I want each trip settled once with frozen gross fee, itemised deductions and net payable so that transporter balances are correct. | One formula (domain service); deductions with cause/basis/evidence; "paid" derived from ledger; can't pay above net without override | Must | 2 |
| US-10.2 | As **EX-2**, I want transporter statements and a debit balance when deductions exceed fees so that recoveries are tracked. | Statement PDF; ageing; receivable from transporter | Must | 2 |
| US-10.3 | As **FL-4 (transporter)**, I want a portal to accept jobs, upload documents, see trips, settlements and dispute deductions so that we stop arguing on the phone. | Partner login (own scope only); dispute flow → adjustment entries | Should | 4 |
| US-10.4 | As **FL-1**, I want document expiry tracking for drivers and trucks (licence, insurance, road-worthiness, permits) that blocks dispatch when expired so that we stay compliant. | Alerts T-30/14/7; block on blocking doc types | Must | 2 |

## E11 — B2B client accounts & dispense (CL-1, CL-2, ST-3)

| ID | Story | Key AC | Pri | Ph |
|---|---|---|:-:|:-:|
| US-11.1 | As **CL-1**, I want to apply for an account with KYC (CAC/RC, TIN, director ID) and be approved by the tenant so that only vetted clients get credit. | Applied→UnderReview→Active/Declined; terms set on approval (prepaid/postpaid, limit, cycle) | Must | 2 |
| US-11.2 ★ | As **CL-2 (driver)**, I want to show a rotating QR or enter a PIN at the pump so that only authorised drivers fuel my company's vehicles. | QR rotates (TOTP-style) or PIN verified server-side; attendant scans; vehicle-driver pairing policy | Must | 2 |
| US-11.3 ★ | As **ST-3**, I want the dispense screen to show the server price, remaining limits and approval state so that I never guess. | Price from PriceControl; per-vehicle/driver/client daily limits in tenant timezone; insufficient balance blocks | Must | 2 |
| US-11.4 | As **CL-1**, I want to approve over-threshold fills in one tap on WhatsApp/push so that drivers aren't stranded. | PendingApproval with TTL; approve/deny link (signed, single-use) | Should | 3 |
| US-11.5 | As **CL-1**, I want an instant receipt per fill and low-balance alerts so that I can reconcile and top up in time. | WhatsApp/SMS/email receipt; burn-rate forecast ("~3 days left") | Should | 3 |
| US-11.6 | As **CL-1**, I want multiple users on my account (admin, finance, viewer) so that my team can work without sharing a login. | Client roles; invite; audit | Should | 2 |
| US-11.7 | As **CL-1**, I want consumption analytics per vehicle (L/day, L/km with odometer) and anomaly flags (two fills/day, fill > tank capacity, odometer regression) so that I detect misuse. | Charts; exports; AI client assistant (AU-5) | Could | 3 |
| US-11.8 | As **CL-1**, I want to fund my wallet by bank transfer to a dedicated virtual account so that top-ups are automatic. | Paystack DVA per client; webhook → idempotent credit | Should | 3 |

## E12 — Billing & collections (EX-2, CL-1, CL-3)

| ID | Story | Key AC | Pri | Ph |
|---|---|---|:-:|:-:|
| US-12.1 ★ | As **EX-2**, I want postpaid invoices generated automatically per billing cycle so that I bill on time. | Draft → review → Issued; numbering per tenant; PDF; VAT lines; NRS fields ready | Must | 2 |
| US-12.2 | As **CL-1**, I want to pay an invoice online (card/transfer) so that payment is easy and matched. | Amount and currency verified; allocation to invoice; overpayment → credit | Must | 2 |
| US-12.3 | As **EX-2**, I want AR ageing and automated reminders (email/WhatsApp) with AI-drafted polite messages so that collections improve. | Ageing buckets; dunning schedule; drafts reviewed or auto-sent per policy | Should | 3 |
| US-12.4 | As **CL-3**, I want delivery notifications with ETA, POD and consolidated invoices so that I can plan and pay. | Notifications per state; consolidated invoice across deliveries | Should | 3 |
| US-12.5 | As **EX-2**, I want credit holds when a client exceeds limit or is overdue so that exposure is capped. | Account → CreditHold automatically; dispense blocked with clear reason | Must | 2 |

## E13 — Finance & period close (EX-2)

| ID | Story | Key AC | Pri | Ph |
|---|---|---|:-:|:-:|
| US-13.1 ★ | As **EX-2**, I want every operational event to post balanced journal entries automatically so that the ledger is always in sync. | Posting rules per event; trial balance always balances (invariant test) | Must | 1/2 |
| US-13.2 | As **EX-2**, I want a month-end close checklist and period lock so that numbers stop moving after reporting. | Checklist: days approved, trips settled, bank reconciled, accruals; lock; reopen with owner reason | Must | 2 |
| US-13.3 | As **EX-2**, I want P&L by station, by trip/order and consolidated, with internal transfers eliminated so that profit isn't double-counted. | Transfer at landed cost (ADR-DM-03); consolidated view eliminates inter-company | Must | 2 |
| US-13.4 | As **EX-2**, I want exports to accounting tools (CSV/Excel, later Sage/QuickBooks/Zoho) so that my accountant can work. | Chart-of-accounts mapping; export per period | Should | 3 |
| US-13.5 | As **EX-1**, I want a monthly board pack (PDF/Excel) with commentary so that I can review performance quickly. | AX-7; generated async; numbers from snapshots | Could | 4 |

## E14 — Command Center & AI (EX-1, EX-3)

| ID | Story | Key AC | Pri | Ph |
|---|---|---|:-:|:-:|
| US-14.1 ★ | As **EX-1**, I want a Command Center with portfolio KPIs (litres, naira, margin, variance %, cash position, receivables, trucks in transit) and an exceptions summary so that I know the state of my business in one glance. | Loads < 2 s from read models; drill-down to source records; mobile-first layout | Must | 2 |
| US-14.2 ★ | As **EX-1**, I want a 7am Morning Brief in WhatsApp/email so that I start the day knowing what needs attention. | AX-1; numbers from pre-computed facts only; links into app; opt-in per channel | Must | 3 |
| US-14.3 | As **EX-1**, I want to ask questions in plain language (English/Pidgin/Hausa) and get answers with charts and citations so that I don't need an analyst. | AX-2; read-only tenant-scoped tools; shows the data used; refuses outside scope | Should | 3 |
| US-14.4 | As **EX-3**, I want a weekly risk radar ranking stations/attendants/drivers by anomaly signals so that I focus audits. | AX-6; signals not accusations; dismiss with reason | Should | 3 |
| US-14.5 | As **EX-1**, I want to connect OpsTrack to Claude (MCP) so that I can analyse my data in my own AI tools. | AE-1; OAuth; read-only; per-user scopes | Could | 4 |

## E15 — Notifications & channels (all)

| ID | Story | Key AC | Pri | Ph |
|---|---|---|:-:|:-:|
| US-15.1 | As **any user**, I want to choose which events reach me on which channel (in-app, push, email, WhatsApp, SMS) with quiet hours so that alerts are useful, not noise. | Preference centre; defaults by role; critical alerts can't be fully muted | Must | 2 |
| US-15.2 | As **PA-1**, I want notification delivery to be queued, retried and tracked so that failures are visible. | L18 states; provider receipts; dead-letter with alert | Must | 1 |
| US-15.3 | As **EX-1**, I want approvals actionable from notifications (signed deep links) so that I approve on the go. | Step-up for large amounts; link single-use and expiring | Should | 3 |

## E16 — Compliance (EX-1, PA-1)

| ID | Story | Key AC | Pri | Ph |
|---|---|---|:-:|:-:|
| US-16.1 | As **EX-1**, I want an NMDPRA compliance pack per station (calibration logs, tank tests, licences, price/dispensing records) so that inspections are painless. | Exportable PDF/zip; expiry tracking; verify formats with current regulations | Should | 3 |
| US-16.2 | As **EX-2**, I want invoices to carry TIN, VAT and NRS e-invoice IRN/QR when enabled so that we comply with MBS. | Provider adapter; IRN stored; failure queue | Should | 4 |
| US-16.3 | As **PA-1**, I want data-retention jobs and a DSAR toolkit so that we meet NDPA obligations. | Retention schedule enforced; export/delete per subject | Must | 2 |

## E17 — Onboarding & data import (EX-1, PA-1)

| ID | Story | Key AC | Pri | Ph |
|---|---|---|:-:|:-:|
| US-17.1 | As **EX-1**, I want a guided setup (org → stations → tanks/pumps/nozzles → staff → prices → bank accounts → opening stock) so that I go live in a day. | Progress checklist; validation; skip/resume | Must | 2 |
| US-17.2 | As **EX-1**, I want to import stations, tanks, customers, trucks and drivers from Excel so that I don't retype everything. | Template download; preview with errors; idempotent import | Should | 2 |
| US-17.3 | As **EX-1**, I want to describe my business in a sentence and get a draft setup to review so that setup is effortless. | AP-3/AI setup draft → editable plan → apply | Could | 4 |

---

## Detailed acceptance criteria for north-star stories (Gherkin)

### US-3.3 / US-3.4: Close the station day
```gherkin
Feature: Station day close
  Background:
    Given station "Kano Rd" has tanks PMS-1 and AGO-1 with day 2027-01-14 Open
    And PMS price effective is ₦1,050/L set by PriceService
    And tank PMS-1 opened at 18,000 L with receipts 0 L
    And nozzle readings sum to 4,200 L for PMS-1

  Scenario: Variance within tolerance
    When the manager records PMS-1 closing dip 13,780 L
    Then dip sales = 4,220 L and meter sales = 4,200 L
    And variance = 20 L (0.48%) which is within the 0.5% tolerance
    And no exception is raised

  Scenario: Cash short beyond tolerance
    Given expected sales value is ₦4,410,000
    When tenders total ₦4,350,000 (cash 1,200,000; POS 2,100,000; transfer 1,050,000)
    Then the board shows "Short ₦60,000"
    And submit requires an explanation
    And on approval a CASH_SHORTAGE exception is created and assigned to the shift supervisor

  Scenario: Self-approval is blocked
    Given Blessing submitted the day
    When Blessing tries to approve it
    Then the server responds 403 "Segregation of duties: submitter cannot approve"
```

### US-5.2: Three-way match on receipt
```gherkin
Scenario: Shortage beyond product tolerance charged per supplier policy
  Given trip T-77 loaded 33,000 L PMS per loading ticket and waybill
  And the PMS tolerance is 0.3% (99 L)
  When station discharge measures 32,780 L
  Then shortage = 220 L, chargeable = 121 L
  And because the supplier type is DEPOT the deduction goes to transporter "Sahel Haulage"
  And the attribution rule and tolerance are snapshotted on the receipt
```

### US-10.1: Trip settlement
```gherkin
Scenario: Payment cannot exceed net payable
  Given trip T-77 settled with gross ₦990,000 and deductions ₦145,200
  Then net payable = ₦844,800
  When finance records a payment of ₦900,000
  Then the server rejects it unless "prepayment" is chosen with approval
```

### US-11.2 / US-11.3: Authorised B2B dispense
```gherkin
Scenario: Driver presents a valid QR within limits
  Given client "Dangote Logistics" is Active (postpaid, limit ₦5,000,000, used ₦4,100,000)
  And vehicle KAN-123-XY has daily limit 300 L and 120 L used today (Africa/Lagos)
  When the attendant scans the driver's QR and enters 150 L AGO
  Then the price is the server AGO price
  And the authorisation is approved and the fill is Dispensed
  And the client admin receives a WhatsApp receipt within 60 seconds
```
