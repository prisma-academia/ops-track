# 13 — New Features & Disruptive Bets

> **Status:** Draft v1 · **Depends on:** `02` vision, `04` gaps, `07` workflows, `12` AI · **Feeds:** `18` roadmap phases 3–4, `19` backlog (`FEAT-*`)
>
> **Thesis:** competitors are either **forecourt automation** (Epump/Fuelmetrics, Smarteye/Smartflow: hardware, ATG and pump automation, e-payments at the pump), **station back-office** (E360, Petrosoft), **fuel cards** (Tango, Fillup, NR Fuel), or **generic fleet/TMS**. No one owns the **depot-to-nozzle chain of custody**: every litre and naira from depot purchase through truck, tank and pump to bank. OpsTrack already links fleet deliveries to station receipts and station cash back to fleet deliveries. The bets below turn that into a **trust network** where owners, transporters, drivers, B2B clients and finance all work on the same evidence. AI is the interface that makes it effortless.
>
> **Scoring:** Impact (1–5) × Confidence (1–5) ÷ Effort (S=1, M=2, L=3, XL=5) → **ICE**. Bets are grouped by surface; the top picks are in §6.

---

## 1. Station (forecourt) bets

| ID | Bet | What it is | Why disruptive | Deps | Effort | ICE |
|---|---|---|---|---|:-:|:-:|
| **S1** | **Station Day + meter-first reconciliation** | `07` W1, with book/dip/meter variance per tank and per attendant, auto-exceptions | Turns a dip log into **loss detection the same day**; most Nigerian stations still reconcile weekly on paper | `08`, `09` | L | 5×5/3 = 8.3 |
| **S2** | **Kiosk mode for shared phones** | Enrolled device, PIN user switching, per-user nozzle assignment | Matches reality (one phone per forecourt) without sharing passwords | Identity v2 | M | 4×5/2 = 10 |
| **S3** | **Snap-to-fill evidence** (POS slips, transfers, teller slips, waybills, loading tickets) | `12` AU-1 with duplicate detection by RRN/reference | Removes the slowest manual step (typing and checking receipts); kills receipt reuse fraud | AI gateway, private storage | M | 5×4/2 = 10 |
| **S4** | **Attendant scorecards & fair accountability** | Per-attendant short/over, variance share, speed, with explanations | Converts suspicion into data; supports staff incentives | S1 | S | 4×4/1 = 16 |
| **S5** | **Calibration & compliance pack** | Litre tests per nozzle, strapping charts, licences, NMDPRA export | Regulatory pressure (Sept 2026 circular on under-dispensing) makes this a must-have | Documents model | M | 4×4/2 = 8 |
| **S6** | **ATG / pump-controller integration** | Adapters for automatic tank gauges and forecourt controllers (vendor APIs where available; Epump/Smarteye/others via partnership) | Continuous tank data → real-time leak/theft alerts; partnership rather than competition with hardware vendors | API v1 + webhooks | XL | 4×2/5 = 1.6 |
| **S7** | **Price-change broadcaster** | Scheduled price with acknowledgements, interim readings, signage checklist photo | Eliminates mid-day price-change disputes | PriceService | S | 3×5/1 = 15 |
| **S8** | **Generator & power log** | Diesel consumption per generator hour, cost per litre sold | A large hidden cost in Nigerian stations | Expenses v2 | S | 3×4/1 = 12 |

## 2. Fleet & trading bets

| ID | Bet | What it is | Why disruptive | Deps | Effort | ICE |
|---|---|---|---|---|:-:|:-:|
| **F1** | **Chain-of-custody ledger (depot → nozzle)** | Every litre tracked through trip legs, receipts, tanks and sales; volume invariant enforced; one view per litre batch | **Core moat**: only OpsTrack connects haulage and forecourt in one system | `09` ledger + stock | L | 5×4/3 = 6.7 |
| **F2** | **Dispatch board with smart assignment** | Availability, capacity, docs, history → ranked trucks with reasons (AU-7) | Faster dispatch, fewer losses (route/driver history) | Master data, docs | M | 4×4/2 = 8 |
| **F3** | **Transporter partner portal** | Accept jobs, upload docs, see trips, settlements, dispute deductions | Removes phone/WhatsApp disputes; **network effect** (transporters bring other customers) | Partner identity, settlement | L | 4×3/3 = 4 |
| **F4** | **Trip settlement & statements** | One formula, frozen amounts, statements, transporter debit balances | Fixes today's broken transporter money (C9) and builds trust | W8 | M | 5×5/2 = 12.5 |
| **F5** | **Depot stock & exposure tracker** | Paid-not-lifted product, in-transit stock, ageing, supplier credit notes | Cash-flow visibility traders lack | Ledger | M | 4×4/2 = 8 |
| **F6** | **Lane intelligence** | Lane P&L, loss % by lane/driver/truck, turnaround, demurrage | Data for rate negotiation and route choices | State timestamps | M | 4×3/2 = 6 |
| **F7** | **Live tracking (phone-first, tracker-ready)** | Driver check-ins + optional GPS tracker adapters; geofences for depots/stations | Low-cost visibility without mandatory hardware | D1 | M | 3×4/2 = 6 |

## 3. Driver bets

| ID | Bet | What it is | Why disruptive | Deps | Effort | ICE |
|---|---|---|---|---|:-:|:-:|
| **D1** | **WhatsApp-first driver experience** | Trip card, check-ins, photos, POD, incident reports through WhatsApp (Business Platform via a BSP) with a lightweight PWA fallback | **Zero install**: works on the phones drivers already have; Pidgin/Hausa-friendly | WhatsApp BSP, AU-6 | L | 5×3/3 = 5 |
| **D2** | **Trip advances & settlement for drivers** | Diesel/toll/feeding/union levy advances with receipts → settlement | Controls the largest leakage in haulage cash | D1, ledger | M | 4×4/2 = 8 |
| **D3** | **Driver safety & conduct score** | Losses, incidents, delays, document validity → score; positive recognition | Reduces losses; supports insurance conversations | F6 | S | 3×3/1 = 9 |

## 4. B2B client (fuel account) bets

| ID | Bet | What it is | Why disruptive | Deps | Effort | ICE |
|---|---|---|---|---|:-:|:-:|
| **C1** | **Secure fuel authorisation** (rotating QR / PIN / OTP) | `07` W5 with layered limits, approvals in one tap, offline allowance for prepaid | Fuel-card-grade control **without plastic cards or POS hardware**; stations can sell to fleets safely | Commercial context | M | 5×4/2 = 10 |
| **C2** | **Client portal v2 + WhatsApp assistant** | Multi-user, statements, invoices, consumption analytics, anomaly flags (AU-5), receipts per fill | Fleet managers get insight usually only big fuel-card companies provide | C1, billing | L | 4×4/3 = 5.3 |
| **C3** | **Dedicated virtual accounts (DVA) & auto-matching** | Paystack DVA per client; bank transfer → instant wallet credit/invoice allocation | Transfers are the dominant B2B payment method in Nigeria; no manual matching | Paystack subaccounts (ADR-PAY-01) | M | 5×4/2 = 10 |
| **C4** | **Wholesale customer & partner-station view** | ETA, POD, invoices, disputes for CL-3 | Better service for bulk buyers; fewer delivery disputes | F1, W6 | M | 3×4/2 = 6 |
| **C5** | **Embedded credit scoring (data-driven B2B credit)** | Score clients from payment behaviour, consumption stability, disputes → suggested credit limits; later partner lenders for invoice financing | Unlocks working capital: a **fintech wedge** on top of operational data | 6+ months of ledger data, legal review | L | 4×2/3 = 2.7 |

## 5. Finance & platform bets

| ID | Bet | What it is | Why disruptive | Deps | Effort | ICE |
|---|---|---|---|---|:-:|:-:|
| **B1** | **Bank-feed reconciliation** | Statement import → later open-banking aggregator feed; rule + ML matching of lodgements, POS settlements, transfers | Reconciliation is the #1 back-office time sink | Ledger, W2 | L | 5×4/3 = 6.7 |
| **B2** | **NRS e-invoicing (MBS) adapter** | IRN/QR via a licensed System Integrator / Access Point Provider | Compliance is becoming mandatory by taxpayer size; competitors are slow | Invoice model | M | 3×4/2 = 6 |
| **B3** | **Paystack subaccounts / split settlement per tenant** | Tenant money settles to the tenant; OpsTrack platform fee via split | Removes the single-merchant risk; enables monetisation | ADR-PAY-01 | M | 4×4/2 = 8 |
| **B4** | **Accounting exports & connectors** | CSV/Excel now; QuickBooks/Zoho/Sage connectors later | Lets accountants adopt without switching tools | Ledger | M | 3×4/2 = 6 |
| **B5** | **OpsTrack MCP server + public API** | `12` AE-1/AE-2 | Owners use their own AI tools on their data; integrators build on OpsTrack | API v1, semantic tools | M | 3×3/2 = 4.5 |
| **B6** | **Benchmarking network (opt-in, anonymised)** | "Your PMS variance is worse than 80% of similar stations in Kano" | Network effect only a multi-tenant platform can offer; strong exec value | Enough tenants, privacy review (k-anonymity) | M | 4×3/2 = 6 |
| **B7** | **Template marketplace for SOPs & policies** | Tolerance presets, approval matrices, checklists per business type | Faster onboarding; codifies best practice | Policies model | S | 3×3/1 = 9 |

---

## 6. Recommended portfolio

**Now (with the core revamp, Phase 2):** S1, S2, S7, F4, C1, S4, plus the hard dependencies for C3/B3 (Paystack model decision).

**Next (Phase 3, AI & channels):** S3 (snap-to-fill), D1 (WhatsApp driver), C3 (DVA), B1 (bank recon v1 with statement import), F2, D2, S5, S8, C2.

**Later (Phase 4, network & platform):** F1 full chain-of-custody view, F3 transporter portal, B2 NRS, B5 MCP/API, B6 benchmarking, C5 credit scoring, S6 ATG integrations, F6, F7, C4, B7.

```mermaid
timeline
  title Disruptive bets sequencing
  Phase 2 : S1 Station Day : S2 Kiosk mode : S7 Price broadcaster : F4 Trip settlement : C1 Fuel authorisation : S4 Scorecards
  Phase 3 : S3 Snap-to-fill : D1 WhatsApp driver : C3 DVA auto-match : B1 Bank recon : F2 Smart dispatch : D2 Advances : S5 Compliance pack : C2 Client portal v2
  Phase 4 : F1 Chain-of-custody : F3 Transporter portal : B2 NRS e-invoice : B5 MCP + API : B6 Benchmarks : C5 Credit scoring : S6 ATG
```

---

## 7. Monetisation hooks (for the product owner)

| Lever | Model |
|---|---|
| Core subscription | Per station/month (Station) + per truck/month (Fleet); tiers by features (AI, compliance, portals) |
| AI add-on | Included quota of AI actions; overage per 1,000 extractions/questions; Morning Brief in all paid tiers |
| Payments | Platform fee via Paystack split on client wallet top-ups/invoice payments (B3) |
| Partner seats | Transporter/client portal seats free (network growth); premium analytics for partners |
| Benchmarks | Premium insight tier (B6) |
| Credit | Referral/origination fees with lending partners (C5), subject to regulatory review |

---

## 8. Guardrails for every bet
- Ships behind entitlements/flags, with an owner, success metric and kill criteria.
- No bet starts before its dependencies in `08`/`09` are in place (no more rules-in-UI shortcuts).
- AI bets follow `12` (proposals, human confirmation on money/stock, evals, cost caps).
- Privacy review (DPIA) for D1 (location), C5 (credit scoring) and B6 (benchmarking).

## Sources
Competitive landscape and regulation as researched for `02`/`10` (vendor claims are press-sourced and unverified): [Fuelmetrics Epump "Always-On" (TechCabal)](https://techcabal.com/?p=168095) · [Petrosoft SmartPump at MEA Energy (BusinessDay)](https://businessday.ng/companies/article/mea-energy-deploys-smartpump-tech-to-automate-fuel-retail-across-nigeria-2/) · [Top fuel cards in Nigeria (TechEconomy)](https://techeconomy.ng/5-top-fuel-cards-and-fleet-management-products-in-nigeria) · [NMDPRA under-dispensing circular (Nairametrics, Sept 2026)](https://nairametrics.com/2026/09/22/nmdpra-threatens-licence-revocation-for-petrol-stations-under-dispensing-products/) · [Paystack Dedicated Virtual Accounts](https://paystack.com/docs/payments/dedicated-virtual-accounts/) · [Paystack split payments](https://paystack.com/docs/payments/split-payments/) · [NRS e-invoicing timeline (Sovos)](https://sovos.com/regulatory-updates/vat/nigeria-nrs-publishes-e-invoicing-timeline/) · [WhatsApp Business Platform](https://developers.facebook.com/docs/whatsapp/cloud-api/)
