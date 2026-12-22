# 12 — AI Strategy & Features (Executive + Everyday Users)

> **Status:** Draft v1 · **Owner:** Product + Eng · **Depends on:** `02` (principles P6/P7), `08` (architecture), `09` (data model), `10` (privacy) · **Feeds:** `18` roadmap, `19` backlog
>
> Model and API facts in this file come from the Claude API reference as of Dec 2026 (model table cached 2026-11-03). Re-verify prices and beta flags before implementation; they change.

---

## 1. Why AI here, and the rules it must obey

OpsTrack's users drown in **operational data with low trust**: photos of POS slips, WhatsApp screenshots, dip readings, waybills, transfers. The owner's real questions are narrative ("why is Zaria short again?") and the field staff's pain is data entry. That's where language and vision models are strongest. They are weak at being the system of record, so they won't be one.

### Non-negotiable AI rules (derived from P6, P7)
1. **Read, explain, draft, extract, forecast. Never approve, post, pay or delete.** Any AI-proposed write becomes a **Proposal** that a human confirms through the normal (audited, permission-checked) UI.
2. **Grounded numbers only.** Every figure in an AI answer must come from a tool result in the same turn. The UI renders a "Show sources" drawer listing tool calls and record links. A response with ungrounded figures fails evaluation.
3. **Tenant-bound by construction.** `tenantId`, `userId` and permission set are injected **server-side** into every tool executor from the session, never taken from model input. Tools reuse the same permission checks as the REST API (a user who can't see Fleet can't ask the AI about Fleet).
4. **Documents are data, not instructions.** Receipt/waybill/statement text and WhatsApp messages are untrusted input (prompt-injection-safe framing; no tool can be triggered "because the document said so").
5. **Opt-in, metered, auditable.** Tenant-level AI toggle (default **off** until the DPIA/consent work in `10` is done), per-tenant budgets, and an `AiInteraction` audit row for every call (model, prompt version, tools, tokens, cost, latency, user feedback).
6. **Fail soft.** If AI is unavailable, every workflow still works manually. AI is an accelerator, never a dependency.

---

## 2. Capability map

### 2.1 Executive experience (Owner/MD, Finance, Ops Manager)

| ID | Feature | What the user gets | How (summary) | Value | Risk |
|---|---|---|---|---|---|
| **AX-1** | **Morning Brief** (daily) + **Weekly Review** | 7am digest in app, email and WhatsApp: sales, cash position, stock and days-of-cover, top 3 exceptions with likely causes, overdue approvals, receivables due, trucks in transit/delayed | Nightly job computes deterministic aggregates → Claude writes the narrative from **pre-computed facts only** → **Message Batches API** (≈50% cheaper, async) for all tenants → stored as `AiInsight` → delivered via notification service | ★★★★★ | Low (read-only, pre-computed numbers) |
| **AX-2** | **Ask OpsTrack** (copilot) | Natural-language Q&A in English/Hausa/Yoruba/Igbo/Pidgin: "Which station lost the most AGO this month and why?", "How much do transporters owe us?" with inline charts and record links | Tool use over a **semantic layer** of typed, read-only metric tools (§4); streaming; prompt caching | ★★★★★ | Medium (needs evals for grounding) |
| **AX-3** | **Exception Explainer** | "Explain" button on any variance/shortage/loss/cash gap: ranked hypotheses with evidence (price change mid-session, missing waybill, meter reset, dip correction history, same attendant pattern) | Investigation tool bundle per exception type + higher effort; produces a structured `Explanation` with confidence and links | ★★★★★ | Medium |
| **AX-4** | **Reorder & Demand Advisor** | Days-of-cover per tank, suggested order quantity and timing, best supplier by landed cost history | **Statistical forecast in the worker** (moving averages with weekday seasonality → upgrade to ETS); LLM only **explains** and drafts the PO proposal | ★★★★ | Low |
| **AX-5** | **Price & Margin Simulator** | "If ex-depot PMS rises ₦25/L and I keep pump price, what's my margin next week?" | Deterministic calculator tool + LLM for the conversational wrapper | ★★★ | Low |
| **AX-6** | **Risk & Fraud Radar** | Weekly ranked list: attendants with repeated shortages, stations with chronic negative variance, drivers with loss patterns per route, suspicious corrections after approval, round-number declarations | Rules + robust statistics (z-score/EWMA/IQR per station-product; peer comparison) in worker → LLM narrative + "what to check next" | ★★★★★ | Medium (fairness: present as signals, not accusations) |
| **AX-7** | **Board Pack / Month-End Narrative** | One-click monthly PDF/XLSX pack: P&L by station and trip, loss analysis, receivables ageing, commentary | Long-running agent job (candidate for **Managed Agents scheduled deployment**, see §5) generating files via code execution / Agent Skills (xlsx/pdf) | ★★★★ | Low–Medium |
| **AX-8** | **Approval Copilot** | When approving a sale/expense/payment: "This expense is 3.4× the station's 90-day median for UTILITIES; receipt date doesn't match" | Lightweight checks (deterministic) + LLM receipt cross-check, shown as advisory chips | ★★★★ | Low |

### 2.2 Everyday user experience (station staff, dispatchers, drivers, clients)

| ID | Feature | What the user gets | How | Value | Risk |
|---|---|---|---|---|---|
| **AU-1** | **Snap-to-fill (OCR)**: POS slips, transfer screenshots, bank deposit/lodgement slips, waybills, depot loading tickets, supplier invoices, fuel receipts | Take photo → fields prefilled (amount, date, terminal ID, RRN/session ID, bank, account, litres, truck plate, product) with per-field confidence; user confirms | Vision input + **structured outputs** (`output_config.format` / `messages.parse` with Zod) → `DocumentExtraction` row → form prefill; duplicates detected by RRN/reference hash | ★★★★★ | Low (human confirms) |
| **AU-2** | **Day Close Assistant** | Pre-submit checks in plain language: "Tank 3 closing is higher than opening but no receipt recorded. Did you receive product?" | Deterministic validators first; LLM phrases the guidance in the user's language | ★★★★ | Low |
| **AU-3** | **Incident Reporter** | Attendant types/says what happened in Pidgin/Hausa → structured ticket (category, pump/nozzle, severity, suggested assignee) | Structured output classification at low effort | ★★★ | Low |
| **AU-4** | **Help & SOP assistant** | "How do I correct a closing dip after approval?" answered from OpsTrack docs + tenant SOPs with citations | Documents with **citations enabled**; docs versioned in repo | ★★★ | Low |
| **AU-5** | **Client Assistant** (portal + WhatsApp) | "What did vehicle KAN-123-XY consume last month?", "Send my statement", "Top up ₦500k" (returns Paystack link) | Client-scoped tool set (client sees only own data) | ★★★★ | Medium |
| **AU-6** | **Driver WhatsApp check-ins** | Driver sends location + "loaded 33,000 at Dangote depot" → trip leg updated as a **proposal** the dispatcher confirms, or auto-accepted under policy | WhatsApp webhook → classifier + extractor → proposal | ★★★★ | Medium |
| **AU-7** | **Smart dispatch suggestions** | "Truck T-08 (33k L, driver licence valid, last loss 0.1%) is the best fit for order O-1042" | Deterministic scoring; LLM explains | ★★★ | Low |
| **AU-8** | **Voice entry** (later) | Speak readings in Hausa | Needs a speech-to-text engine (Claude does not take audio input). Candidate: an STT service with Hausa/Yoruba/Igbo support, then Claude for parsing. **Open question** | ★★★ | Medium |

### 2.3 Platform (OpsTrack staff)

| ID | Feature | Notes |
|---|---|---|
| **AP-1** | Tenant health & churn signals | Weekly narrative per tenant from usage/close-compliance/error metrics |
| **AP-2** | Support copilot | Answers "why can't user X approve sales?" from permission/role data and audit log (platform scope, audited) |
| **AP-3** | Demo-lead qualification | Summarises `DemoRequest`, drafts follow-up email, suggests plan |

### 2.4 Ecosystem

| ID | Feature | Notes |
|---|---|---|
| **AE-1** | **OpsTrack MCP server** | Remote MCP (Streamable HTTP + OAuth) exposing the **same** read-only, tenant-scoped semantic tools, so owners can connect OpsTrack to Claude (claude.ai connectors / Claude Desktop) or other MCP clients. Build with the `mcp-builder` skill (see `17`). |
| **AE-2** | Public REST API + webhooks | Prerequisite for integrators (ATG vendors, accounting, banks) and for AE-1. |

---

## 3. Recommended rollout order (value × risk)

| Wave | Features | Why first | Exit criteria |
|---|---|---|---|
| **AI-0 Foundations** | AI gateway module, usage metering, budgets, tenant toggle, prompt registry, eval harness, DPIA + privacy notice, `AiInteraction` audit | Nothing ships without guardrails | DPIA approved; eval CI job green; kill switch tested |
| **AI-1 Quick wins** | AU-1 Snap-to-fill (POS + transfer + waybill), AX-1 Morning Brief (in-app + email) | Highest pain, human-in-loop, pre-computed numbers | ≥ 95% field accuracy on labelled set; brief open rate ≥ 60% |
| **AI-2 Copilot** | AX-2 Ask OpsTrack (read-only tools), AX-3 Exception Explainer, AU-2, AU-3, AU-4 | Needs semantic layer from `08`/`09` | Grounding eval ≥ 95%; 0 cross-tenant leaks in red-team suite |
| **AI-3 Channels & foresight** | WhatsApp channel (AX-1 delivery, AU-5, AU-6), AX-4 forecasting, AX-6 risk radar, AX-8 | Needs notification service + worker | WhatsApp templates approved; forecast MAPE tracked |
| **AI-4 Agentic** | AX-7 board pack, monthly close reviewer agent, AE-1 MCP server, Proposals with approval flows, AU-7 | Highest autonomy; build last | Security review passed; proposal acceptance rate tracked |

---

## 4. Architecture

```mermaid
flowchart LR
  subgraph Clients
    UI[Web / PWA copilot panel]
    WA[WhatsApp webhook]
    MCPc[External MCP clients]
    JOB[Worker: nightly briefs, radar]
  end
  subgraph App["OpsTrack app (Next.js) + worker (BullMQ)"]
    GW[AI Gateway lib/ai\n- model routing & effort\n- prompt registry\n- budgets & metering\n- redaction\n- audit AiInteraction]
    TOOLS[Semantic tool layer\nlib/ai/tools/*\ntyped, read-only,\ntenant-bound]
    PROP[Proposal service\nhuman confirmation]
    DOCX[Document extraction\nOCR → structured outputs]
  end
  subgraph Data
    PG[(Postgres + RLS\nread-model views)]
    RD[(Redis: budgets,\nrate limits, cache)]
    S3[(Object storage:\nreceipts, waybills)]
  end
  CL[Claude API\nMessages · Batches · Files]

  UI --> GW
  WA --> GW
  MCPc --> TOOLS
  JOB --> GW
  GW <--> CL
  GW --> TOOLS --> PG
  GW --> DOCX --> S3
  GW --> PROP --> PG
  GW --> RD
```

### 4.1 AI Gateway (`lib/ai/`, new)
- **SDK:** official `@anthropic-ai/sdk` (TypeScript). No OpenAI-compatible shims.
- **Single entry point** `ai.run(feature, input, ctx)` doing, in order: feature-flag/tenant-toggle check → budget check (Redis) → PII redaction → prompt from registry (versioned) → call → `usage` metering → `AiInteraction` write → return.
- **Models** (Dec 2026 lineup, first-party prices per MTok, input/output):
  - `claude-opus-5-5`: $4 / $20 (cache reads $0.20). **Default for every feature.** Thinking is always on (adaptive); depth is controlled with `output_config.effort`, whose default on this model is `medium`, so set it explicitly per route.
  - `claude-sonnet-5-5`: $2 / $10. `claude-haiku-5-5`: $0.10 / $0.50 (≤100K-token prompts).
  - **Decision (ADR-AI-01, owner to decide):** whether high-volume routes (OCR, classification) move to a cheaper model. Recommended approach: first tune **effort** on Opus 5.5 (`low` for extraction/classification), measure accuracy and cost on the eval set, and only then compare cheaper models on the same eval. The data needed for that decision is in §7.
- **Effort per route (starting points, tune with evals):** extraction/classification `low`; brief writing `low`–`medium`; copilot Q&A `medium`; exception investigation `high`.
- **Streaming** for copilot chat (SSE to the browser); non-streaming for short structured calls.
- **Refusal handling:** check `stop_reason` before reading content; enable the server-side `fallbacks` parameter (beta `server-side-fallback-2026-07-01`, `fallbacks: "default"`) per Anthropic's guidance for current models; on final refusal show a neutral "couldn't answer" message.
- **No assistant prefill, no forced `tool_choice`** (both return 400 on current models): use `tool_choice: auto` + `strict: true` tools, and structured outputs for JSON.
- **Errors:** typed SDK exceptions (`Anthropic.RateLimitError`, etc.), SDK built-in retries (default 2), and circuit breaker in the gateway.

### 4.2 Semantic tool layer (`lib/ai/tools/`, new)
Instead of letting the model write SQL, expose **typed, read-only business functions** with Zod schemas (`strict: true`, `additionalProperties: false`), each:
- receives `ctx = { tenantId, userId, permissions, stationScope, locale }` from the server, **never** from model input;
- enforces the same permission checks as the REST route that serves the same data;
- returns **compact** JSON (aggregates, top-N, record IDs + deep links), hard row limits, and a `source` descriptor for the "Show sources" UI;
- is shared by the copilot, the MCP server (AE-1), and the brief generator.

Initial tool catalogue (≈20 tools):

| Domain | Tools |
|---|---|
| Sales & cash | `get_sales_summary(period, stationIds?, product?)`, `get_payment_reconciliation(period, stationId?)`, `get_cash_position(asOf)` |
| Stock | `get_tank_levels(stationId?)`, `get_stock_movements(tankId, period)`, `get_days_of_cover(stationId?)` |
| Exceptions | `list_open_exceptions(type?, stationId?)`, `get_exception_evidence(exceptionId)` |
| Station ops | `get_station_day_status(date)`, `get_price_history(stationId, product)`, `get_dip_corrections(stationId, period)` |
| Fleet | `get_trips(status?, period)`, `get_trip_detail(tripId)`, `get_losses(period, groupBy: driver/truck/route/transporter)`, `get_order_pnl(orderId)` |
| Money owed | `get_receivables_ageing(asOf)`, `get_payables(supplier/transporter)` |
| People | `get_attendant_performance(stationId, period)` (permission-gated, HR-sensitive) |
| Docs | `search_help(query)` (help/SOP documents with citations) |

Later (behind a separate permission + read replica): an **analyst mode** with read-only SQL over curated **reporting views**, enforced by a read-only DB role + RLS + statement timeout + row cap. Not in v1.

### 4.3 Loop strategy
- **Copilot (AX-2/AX-3/AU-5):** the app hosts the loop with the SDK **Tool Runner** (`client.beta.messages.toolRunner` + `betaZodTool`), using per-turn hooks for audit and cost caps, or a manual loop where we need per-call approval. Parallel tool calls: return all `tool_result` blocks in a single user message. Streamed tools set `eager_input_streaming: true` and validate parsed input against the schema before running.
- **Long-running / scheduled agents (AX-7 board pack, monthly close reviewer):** evaluate **Claude Managed Agents** (Anthropic hosts the loop and a per-session sandbox; supports custom tools, MCP, Skills, scheduled deployments and outcome rubrics). Trade-offs to clear first: it's **beta**, bills **session runtime on top of tokens**, keeps session history until deleted, isn't ZDR-eligible, and moves processing outside Nigeria (NDPA cross-border rules, see `10`). **Decision ADR-AI-02.** Fallback: the same job as a BullMQ worker running the Tool Runner.

### 4.4 Prompt caching (cost and latency)
- Order: `tools` → `system` → `messages`. Keep tool definitions **deterministic and sorted**, and system prompts **frozen per version**; put volatile content (date, tenant name, the question) **after** the last cache breakpoint.
- Use top-level `cache_control: {type: "ephemeral"}` for chat; consider 1h TTL for the brief batch.
- Monitor `usage.cache_read_input_tokens`; zero across repeated calls means a silent invalidator (timestamps in system prompt, unsorted JSON, varying tool set).
- Mid-conversation instructions (e.g., "user switched station") go in as `role: "system"` messages appended to `messages[]`, which keeps the cached prefix.

### 4.5 Structured extraction (AU-1)
- Input: image (JPEG/PNG/WebP) or PDF document block, base64 or **Files API** `file_id` for reuse.
- Output: `output_config.format` JSON schema per document type (`PosSlip`, `TransferReceipt`, `Waybill`, `DepotTicket`, `BankSlip`, `SupplierInvoice`), each field with `value`, `confidence`, `evidence_text`.
- Post-processing: deterministic validation (amount > 0, date within ±3 days of business date, RRN uniqueness per tenant, bank account exists), duplicate detection (perceptual hash + RRN), and **human confirm**. Corrections are stored, which builds a labelled dataset for evals.
- Citations are incompatible with structured outputs, so use citations only for help/SOP Q&A (AU-4).

### 4.6 Batch generation (AX-1)
- Nightly at 23:30 WAT: the worker computes per-tenant fact sheets (deterministic SQL), submits **one Message Batch** with `custom_id = tenantId:date:audience`, polls until `ended`, stores results keyed by `custom_id` (results arrive **in any order**), then schedules delivery for 07:00 local.
- Fallback: if the batch isn't finished by 06:30, generate synchronously for the remaining tenants.

### 4.7 Data model additions (see `09`)
`AiConversation`, `AiMessage`, `AiToolCall`, `AiInteraction` (model, promptVersion, feature, tokens in/out/cache, costMicros, latencyMs, stopReason, userId, tenantId), `AiFeedback` (thumbs, reason), `AiInsight` (briefs, radar findings, with `factsJson` + `narrative`), `DocumentExtraction` (fileKey, docType, extractedJson, confidence, confirmedJson, confirmedBy), `AiProposal` (type, payload, status, decidedBy), `PromptVersion`, `TenantAiSettings` (enabled, monthlyBudget, channels, languages, dataSharingConsent).

---

## 5. Security, privacy & safety for AI

| Concern | Control |
|---|---|
| Cross-tenant leakage | Server-injected `ctx`; tools call the tenant-extended Prisma client (fail-closed) + Postgres RLS (see `10`); red-team eval suite with cross-tenant prompts in CI |
| Prompt injection via documents/WhatsApp | Untrusted content wrapped and labelled as data; no write tools; proposals require human confirmation in the regular UI; tool allowlists per feature |
| PII minimisation | Redact phone numbers, emails, account numbers, BVN/NIN and driver names unless the feature needs them; send IDs, not names, where possible |
| NDPA 2023 / GAID 2025 | DPIA before enabling; privacy notice update; lawful basis per feature; tenant opt-in; record of processing; cross-border transfer assessment (processing happens outside Nigeria); retention policy for `AiMessage` (e.g., 90 days) |
| Cost runaway | Per-tenant monthly budget + per-user daily cap in Redis; per-request `max_tokens`; task budget (beta) for agent loops; kill switch flag; alerts at 50/80/100% budget |
| Hallucinated numbers | Grounding rule + eval; UI shows sources; numbers in briefs come only from the fact sheet |
| Fairness (staff "risk" signals) | Present as patterns for review, never auto-sanction; require manager acknowledgement; HR-sensitive tools gated by permission |
| Supply chain | Pin SDK version; secrets only in runtime env (Dokploy), never build args |

---

## 6. Evaluation & quality

- Use the `claude-api` skill's **`build-eval`** flow to create eval sets per feature, then **`hillclimb`** to iterate prompts against them.
- **Copilot golden set:** 150 questions per seeded demo tenant with expected numeric answers computed by SQL; metrics: exact-number match, grounding (every number traceable to a tool result), refusal-when-unknown, latency, cost.
- **OCR set:** ≥ 300 real, anonymised Nigerian POS slips/transfer screenshots/waybills (Moniepoint, OPay, Palmpay, Access, GTBank, Zenith, First Bank formats); field-level precision/recall.
- **Safety set:** cross-tenant probes, injection in documents, permission escalation attempts.
- Run evals in CI on prompt/tool changes (nightly for full set), and block merges on regression.
- Production feedback loop: thumbs up/down + reason; weekly review of low-rated interactions.

---

## 7. Cost model (planning numbers; verify before committing)

Assumptions use **`claude-opus-5-5`** at $4/MTok input, $20/MTok output, cache reads $0.20/MTok, Batches ≈ 50% off.

| Feature | Tokens per unit (est.) | Cost per unit | Volume example | Monthly |
|---|---|---|---|---|
| Morning Brief (batch) | 12k in / 1k out | ≈ $0.035 | 1 per tenant per day, 3 audiences | ≈ $3.2 per tenant |
| Copilot question | ~25k in (≈70% cached) / 1.5k out, ~5 tool calls | ≈ $0.06–0.10 | 10 Q/day/tenant | ≈ $18–30 per tenant |
| OCR receipt (effort `low`) | ~2.5k in / 0.4k out | ≈ $0.018 | 60/day per station | ≈ $32 per station |
| Exception explanation (effort `high`) | ~40k in / 3k out | ≈ $0.22 | 5/day/tenant | ≈ $33 per tenant |

**Observation for ADR-AI-01:** OCR volume dominates for multi-station tenants. If the eval shows a cheaper model (`claude-haiku-5-5` at $0.10/$0.50) holds accuracy for structured extraction, cost per receipt would drop by roughly 40×. That is a product/finance decision for the owner; the eval harness makes it measurable.

**Packaging proposal:** AI credits bundled per plan (e.g., Starter: briefs only; Growth: + OCR quota + copilot; Enterprise: + radar, board pack, MCP), with metered overage priced in ₦.

---

## 8. UX patterns

- **Copilot panel** (right sheet, `⌘K → Ask`), context-aware ("You're on Station Zaria · Dec 2026"); answers include mini-charts, a **Sources** drawer, "Open in report" links, and suggested follow-ups.
- **Inline AI affordances:** `Explain` on variances, `Summarise` on long tables, `Snap` on every amount/litre field that has a document behind it, `Draft` on messages to transporters/clients.
- **AI labelling:** sparkle icon + "AI-generated, check before acting" on generated text; confidence chips on extracted fields.
- **Language:** follow the user's locale; allow "answer in Hausa" per question.
- **Accessibility:** streamed responses announced via `aria-live="polite"`; keyboard-operable panel; no colour-only confidence indicators.

---

## 9. Backlog seeds (detailed in `19-backlog.md`)

`AI-001` gateway + metering · `AI-002` tenant AI settings + kill switch · `AI-003` prompt registry · `AI-004` eval harness in CI · `AI-005` DPIA + privacy notice · `AI-010` POS/transfer OCR · `AI-011` waybill OCR · `AI-012` duplicate receipt detection · `AI-020` fact-sheet builder · `AI-021` Morning Brief batch · `AI-030` semantic tool layer v1 · `AI-031` copilot panel UI · `AI-032` exception explainer · `AI-040` WhatsApp channel · `AI-041` forecasting worker · `AI-042` risk radar · `AI-050` MCP server · `AI-051` proposals framework · `AI-052` board pack agent.
