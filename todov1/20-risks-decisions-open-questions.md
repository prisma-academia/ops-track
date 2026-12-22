# 20 — Risks, Decisions (ADRs) & Open Questions

> **Status:** Draft v1 · Living document. Review at every phase gate (`18`).

---

## 1. Risk register

Likelihood/Impact: H/M/L.

| ID | Risk | L | I | Mitigation | Owner |
|---|---|:-:|:-:|---|---|
| R-01 | **Active exploitation before Phase 0 fixes land** (reset-OTP takeover, unauthenticated delivery sync, cross-tenant fleet reads) | M | H | Ship SEC-001/002/011/003 first, within days; review access logs for abuse of those endpoints; rotate admin passwords after fixing | Eng lead |
| R-02 | **Historic data is wrong** (transporter balances, double SALE movements, unreversed `STATION_SALE` rows), and customers dispute the new numbers | H | H | Opening-balance cut-over, not historic replay; variance reports signed off by tenant finance; dual-run before switching | PO + Finance SME |
| R-03 | **Mobile app breakage** during API changes (app is in another repo; contract implicit) | H | H | Contract tests pinning the current API (Phase 0), `/api/v1` with versioning, monorepo (ADR-ARCH-02), staged rollout with app version checks | Mobile lead |
| R-04 | **Scope/timeline overrun** (revamp + features + AI at once) | H | M | Strict phase gates; P0/P1 discipline; bets only after foundations; agent-assisted delivery with in-house skills | PO |
| R-05 | **Change resistance at stations** (new day-close discipline, meter readings, SoD) | M | H | Contextual research, pilot tenant, training in local languages, "flag don't block" rule, measurement-mode migration path (DIP→HYBRID→METER) | PO + CS |
| R-06 | **Shared-infrastructure contention** (shared Postgres/Redis limits, eviction policy breaks BullMQ) | M | M | Confirm limits (`15` §17); connection budget; dedicated queue Redis if needed; plan for a dedicated PG in year 2–3 | DevOps |
| R-07 | **Wildcard TLS/Traefik misconfiguration** causes an outage for all tenants | M | H | Staging CA tests; change window; rollback plan; uptime checks on a canary tenant | DevOps |
| R-08 | **RLS performance or correctness regressions** | M | M | Pilot on 3 contexts with perf tests; policy indexes; `SET LOCAL` per tx; feature-flag fallback | Eng lead |
| R-09 | **AI hallucination or overreach** in money/stock contexts | M | H | Pre-computed facts only for briefs; read-only tools; proposals with human confirmation; evals and red-team suite; kill switch (`12`) | AI lead |
| R-10 | **AI cost blow-up** | M | M | Metering, per-plan caps, caching, Batch API for briefs, effort tuning per route; monthly cost review | AI lead |
| R-11 | **NDPA non-compliance** (cross-border AI processing, GPS tracking, ID documents, DCPMI duties) | M | H | DPO, ROPA, DPIAs before AI/driver tracking; processor agreements; retention jobs (`10` §3–4) | DPO |
| R-12 | **Payments/licensing risk** (single platform Paystack account collecting tenants' money) | M | H | ADR-PAY-01: subaccounts/split or per-tenant keys; legal review | Mgmt |
| R-13 | **Regulatory change** (NMDPRA formats, NRS e-invoicing timelines) | M | M | Adapter interfaces; verify gazetted requirements before building formats; partner with a licensed APP | PO |
| R-14 | **Key-person dependency** (most code by one contributor; velocity dropped since Oct 2026) | H | M | ADRs, in-house skills documenting domain rules, pairing, tests as documentation | Eng lead |
| R-15 | **Supply-chain risk from third-party skills/MCP servers/plugins** | M | M | Skill intake policy, pinned versions, review before install, least-privilege MCP (`17`) | Eng lead |
| R-16 | **Offline sync conflicts** create silent data errors | M | H | Commands-based protocol, conflicts → exceptions, never silent overwrite; device test lab | Mobile lead |
| R-17 | **Bank/POS data access**: statement formats vary and open-banking APIs are immature | H | M | Start with file import (CSV/XLSX/PDF) + matching; aggregator later (ADR-INT-02) | Finance SME |
| R-18 | **WhatsApp template approval and messaging costs** | M | M | BSP selection early; template library; cost per tenant tracked; fallbacks (SMS/email) | PO |

---

## 2. Architecture & product decisions (ADRs)

Status: **Proposed** = recommended, awaiting owner sign-off · **Open** = needs input · **Accepted** = agreed.

| ADR | Question | Options | Recommendation | Status |
|---|---|---|---|---|
| ADR-ARCH-01 | Overall architecture | (a) modular monolith web+worker; (b) microservices | **(a)**: team size, coupling, and the shared Dokploy services | Proposed |
| ADR-ARCH-02 | Mobile codebase | (a) monorepo with Expo app + shared contracts; (b) separate repos + published SDK | **(a)** | Proposed (needs mobile repo access) |
| ADR-ARCH-03 | Async processing | (a) outbox + BullMQ; (b) Dokploy schedules hitting HTTP routes; (c) Workflow SDK / durable workflows | **(a)**; revisit (c) for long multi-step workflows later | Proposed |
| ADR-ARCH-04 | Money source of truth | (a) double-entry ledger; (b) keep stored balances | **(a)** | Proposed |
| ADR-ARCH-05 | Offline sync | (a) commands + idempotency + conflicts→exceptions; (b) state sync (CRDT/replication) | **(a)** | Proposed |
| ADR-ARCH-06 | API surfaces | Server Actions for web; `/api/v1` + OpenAPI for mobile/partners | As stated | Proposed |
| ADR-SEC-01 | Auth stack | (a) keep custom, harden; (b) adopt Better Auth/Auth.js; (c) external IdP | **(a)**; revisit for enterprise SSO | Proposed |
| ADR-SEC-02 | Tenancy enforcement | App wall only vs three walls (app + composite FKs + RLS) | **Three walls** | Proposed |
| ADR-DM-01 | Counterparties | Unified Party + roles vs keep Customer/Client/Organization | **Party + roles** | Proposed |
| ADR-DM-02 | Ledger design | Custom tables (`09` §4) vs external ledger service | **Custom in Postgres** | Proposed |
| ADR-DM-03 | Internal deliveries | (a) inventory transfer at landed cost (management transfer-price view optional); (b) keep booking as sales | **(a)**: needs confirmation (Q-04) | Open |
| ADR-DM-04 | Sales measurement | METER / DIP / HYBRID per station, default HYBRID for new tenants, DIP for migrated until switched | As stated | Proposed |
| ADR-INF-01 | Hosting region & data residency | Nigeria-based DC / EU / other | Decide with DPO (NDPA cross-border rules), latency and cost | Open |
| ADR-INF-02 | Platform host naming | dedicated hosts: `app.` (account/billing), `admin.` (platform console), `api.`, `{tenant}.`, `status.` | As in `22` §1; names from env (D-01/D-02 in `24`) | Proposed (user asked for dedicated subdomains) |
| ADR-INF-03 | Object storage | Shared MinIO on the VPS + R2 offsite | **Shared MinIO** (`21` §3) | Accepted (already operated) |
| ADR-PAY-01 | Payment gateway | **Yusr** (user decision 2026-12-22) replaces Paystack. Platform subscriptions on the OpsTrack Yusr account; tenant client-collections via BYO Yusr key per tenant | As in `23`; Paystack removal timing is D-06 | Accepted (gateway) / Open (D-05, D-06) |
| ADR-FIS-01 | NRS e-invoicing | Direct integration vs licensed System Integrator / Access Point Provider | **APP partner** | Proposed |
| ADR-INT-02 | Bank data | File import → aggregator (e.g., open-banking provider) | File import first | Proposed |
| ADR-AI-01 | Model for high-volume OCR | Default `claude-opus-5-5` vs a cheaper model (Sonnet/Haiku) for extraction | Start on the default; switching to a cheaper model is the **owner's** decision after evals show quality holds | Open |
| ADR-AI-02 | Scheduled/long-running agents | Claude Managed Agents (beta; session runtime billing; not ZDR-eligible; cross-border) vs self-hosted Tool Runner in the BullMQ worker | Evaluate after DPIA; default self-hosted | Open |
| ADR-UX-01 | Icon/map/component libs | lucide + MapLibre + Radix only | As stated | Proposed |
| ADR-UX-02 | Default theme | Light (default) + Field (high-contrast) + Dark (opt-in) | As stated | Proposed |

ADRs will be filed as `docs/adr/NNNN-title.md` (MADR format) when work starts. This plan only lists them.

---

## 3. Open questions (need owner/stakeholder input)

| ID | Question | Why it matters | Asked of |
|---|---|---|---|
| Q-01 | Where is the **Expo mobile app** repo, who maintains it, and which API routes/headers does it depend on? | Contract tests, `/api/v1` migration, monorepo | Owner / mobile dev |
| Q-02 | How many **live tenants/stations/trucks** are in production today, and how much data? | Migration effort, cut-over plan, perf baselines | Owner |
| Q-03 | Is the **single Paystack account** collecting tenant money intentional? Do tenants already settle elsewhere? | ADR-PAY-01, legal risk | Owner / legal |
| Q-04 | Should deliveries to **INTERNAL** stations be sales (current) or **transfers at landed cost**? | ADR-DM-03, P&L correctness | Owner / finance |
| Q-05 | Is the **maintenance cost** intentionally both a company cost and a transporter deduction? Is the client-borne transport fee treatment intended? | Settlement formula | Fleet finance |
| Q-06 | What are the **tolerance norms** used by customers (transit loss allowance per product, tank variance %, evaporation)? | Defaults for policies | Ops SMEs |
| Q-07 | Which **shared services** exist exactly (notification API: email/SMS/WhatsApp/push? alerting tool? S3? observability stack?) and their limits (PG `max_connections`, Redis eviction)? | `15` §17 | DevOps owner |
| Q-08 | **Voice input** in Hausa/Yoruba/Igbo/Pidgin: which speech-to-text provider is acceptable (Claude doesn't take audio input)? | AU-8, I18N | Owner / DPO |
| Q-09 | Appetite for **Claude Managed Agents** (beta, runtime billing, cross-border) vs self-hosted agents? | ADR-AI-02 | Owner / DPO |
| Q-10 | Pricing & packaging: per station/per truck? AI quotas? Portal seats free? | `13` §7, entitlements | Owner |
| Q-11 | Who are the **pilot tenants** for Phase 2 dual-run, and can we shadow their day close? | Research and pilot | Owner / CS |
| Q-12 | Do stations have **pump totaliser** access/reliability to switch to METER mode? Any ATG hardware installed? | ADR-DM-04, S6 | Ops SMEs |
| Q-13 | Hosting region preferences or customer contractual requirements (data residency)? | ADR-INF-01 | Owner / DPO |
| Q-14 | Is **NRS e-invoicing** needed by any current customer now (large taxpayers)? | B2 priority | Finance |
| Q-15 | Which languages matter most per region (Hausa in the north, Yoruba in the south-west, Pidgin everywhere?) | I18N order | Owner / CS |
| Q-16 | Brand: confirm the palette (#e76a2f / #000e2d / #da7545) and any logo/typeface guidelines | DS tokens | Owner / design |
| Q-17 | Git status shows many **deleted docs and scripts** (`prd.md`, `docs/gaps/*`, `scripts/*`). Intentional cleanup, or should they be restored for context? | Earlier planning context may exist there | Owner |

---

## 4. Assumptions made in this plan (validate early)
1. The Dokploy environment runs Traefik v3 and supports a custom DNS-01 resolver (`15` §4).
2. Shared Postgres is ≥ 15 and allows a dedicated database plus roles and common extensions.
3. The team can run GitHub Actions and push to GHCR.
4. Tenants accept a stricter day-close discipline in exchange for automatic reconciliation.
5. Anthropic API usage is acceptable under NDPA with appropriate notices/DPIA (or AI features can be disabled per tenant).
6. Existing tenants can tolerate a planned maintenance window for the migration cut-over.
