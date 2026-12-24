# OpsTrack Revamp Plan: `todov1/`

> **What this is:** a complete, research-backed plan to revamp OpsTrack (multi-tenant SaaS for Nigerian downstream fuel: stations + haulage/trading) for production on **Dokploy** with existing shared services (Postgres, Redis, notifications, alerting).
> **What this is not:** code changes. **Nothing outside this folder was modified.** Each file lists what it depends on and what it feeds.
> **Prepared:** 2026-12-22, from a read-only audit of `main` @ `076b8ac` (five parallel audits, with critical findings re-verified by hand) plus web research on Dokploy, Next.js 16, Prisma 7, Nigerian regulation (NDPA/GAID, NRS e-invoicing, NMDPRA), competitors, and the Claude agent-skills ecosystem.

---

## Reading order

| # | File | Read it if you are… | One-line summary |
|---|---|---|---|
| 01 | [Executive summary](01-executive-summary.md) | everyone | Verdict, the **fix-now security list**, top 10 moves, decisions needed |
| 02 | [Vision, principles & personas](02-vision-principles-personas.md) | product, design, leadership | "Every litre depot→nozzle, every naira pump→bank"; 12 core principles; 14 personas; glossary |
| 03 | [Current-state audit](03-current-state-audit.md) | engineering | As-is architecture, scorecard, ranked findings with `file:line` evidence, strengths to keep |
| 04 | [Gap analysis](04-gap-analysis.md) | product, engineering | Architectural, workflow, feature and non-functional gaps with priorities |
| 05 | [User stories](05-user-stories.md) | product, QA, engineering | 17 epics, ~100 stories with acceptance criteria; Gherkin for north-star flows |
| 06 | [Lifecycles & state machines](06-lifecycles-state-machines.md) | engineering, product | 20 lifecycles (tenant → AI proposal) as explicit server-side transition tables |
| 07 | [Target workflows](07-workflows-to-be.md) | product, ops, engineering | 11 to-be workflows (Station Day, cash, receipts, pricing, dispense, billing, dispatch, settlement, month-end, onboarding, exceptions) |
| 08 | [Target architecture](08-target-architecture.md) | engineering | Modular monolith (web + worker), bounded contexts, `defineRoute`, outbox, API v1, offline sync |
| 09 | [Data model & ledger](09-data-model-ledger-revamp.md) | engineering, finance | Party model, double-entry ledger + CoA + posting rules, money/time types, migration plan |
| 10 | [Security, privacy & compliance](10-security-privacy-compliance.md) | engineering, DPO, leadership | **P0 hotfix track SEC-001..011**, RBAC v2/SoD, three-wall tenancy, NDPA/GAID, NRS, NMDPRA |
| 11 | [UX, design system & accessibility](11-ux-design-system-accessibility.md) | design, frontend | One workspace IA, role "Today" homes, key screens, Forecourt DS, WCAG 2.2 AA fixes, i18n |
| 12 | [AI strategy & features](12-ai-strategy-and-features.md) | product, engineering, leadership | Exec + everyday AI (OCR, Morning Brief, copilot, explainer, risk radar), architecture, evals, cost, NDPA |
| 13 | [New features & disruptive bets](13-new-features-disruptive-bets.md) | leadership, product | Scored bets: Station Day, kiosk mode, QR fuel authorisation, WhatsApp driver, DVA, bank recon, transporter portal, MCP |
| 14 | [Scalability, performance & observability](14-scalability-performance-observability.md) | engineering, ops | SLOs, capacity model, hotspot fixes, k6 scenarios, metrics/dashboards |
| 15 | [Dokploy deployment](15-dokploy-deployment.md) | DevOps, engineering | Topology, multi-stage Dockerfile, wildcard TLS, env contract, PG/Redis, migrations, worker, backups, go-live runbook |
| 16 | [Testing, quality & CI](16-testing-quality-ci.md) | engineering, QA | Test pyramid, invariants, isolation suite, e2e journeys, GitHub Actions, Definition of Done |
| 17 | [Agent skills & dev workflow](17-agent-skills-dev-workflow.md) | engineering | Local + marketplace skills/plugins, MCP servers, 10 in-house skills to write, guardrails |
| 18 | [Roadmap & phases](18-roadmap-phases.md) | everyone | Phases 0–4 with gates and target dates (Jan–Q4 2027) |
| 19 | [Backlog](19-backlog.md) | engineering, PM | ~150 prioritised items with size, phase, dependencies, acceptance |
| 20 | [Risks, decisions & open questions](20-risks-decisions-open-questions.md) | leadership, PM | Risk register, ADR list with recommendations, 17 open questions, assumptions |
| 21 | [VPS inventory & Dokploy fit](21-vps-inventory-dokploy-fit.md) | DevOps, engineering | What already runs on the shared Dokploy VPS (shared Postgres/Redis/MinIO/GlitchTip/ntfy/Uptime Kuma/mail/WhatsApp/registry) and how OpsTrack plugs in |
| 22 | [Subdomains & Platform Console](22-domains-and-platform-console.md) | product, engineering | Dedicated hosts (`app.`, `admin.`, `api.`, `{tenant}.`, `status.`), plus a robust admin, communication and support console |
| 23 | [Self-serve lifecycle & billing on Yusr](23-self-serve-lifecycle-and-billing-yusr.md) | product, engineering, finance | Zero-touch signup → trial → pay → renew → dunning → suspend → reactivate → cancel/export/delete, on Yusr |
| 24 | [Build log & decisions waiting for you](24-build-log-and-pending-decisions.md) | owner | **Start here when you're back:** decisions D-01..D-16 and build progress |
| 25 | [Secrets rotation & Dokploy hardening](25-secrets-rotation-and-hardening.md) | ops | Per-secret rotation steps, incident playbooks, quarterly hardening checklist (OPS-014) |

**Fast paths**
- *Leadership (15 min):* 01 → 02 §1–3 → 13 §6 → 18 (gantt) → 20 §3.
- *Phase 0 engineers:* 01 → 10 §0 → 15 → 16 → 19 §0–2.
- *Designers:* 02 §5 → 05 → 07 → 11 → 12 §7.
- *AI work:* 12 → 08 §6 → 09 §6, §9 → 14 §7.3.

---

## Conventions

| Convention | Meaning |
|---|---|
| `path:line` | Evidence in the repo at commit `076b8ac` (line numbers drift; search the symbol) |
| ✅ | Finding re-verified by hand during planning |
| **[verify on server]** / **[UNVERIFIED]** | Depends on the specific Dokploy/Traefik install or on sources that couldn't be confirmed |
| P0/P1/P2/P3 | Priority: blocker-now / revamp core / differentiation / later |
| S/M/L/XL | ≤ 2 days / ≤ 1 week / ≤ 3 weeks / > 3 weeks |
| Ph 0–4 | Roadmap phase (`18`) |
| Persona IDs | PA-1, EX-1..3, ST-1..3, FL-1..4, CL-1..3 (`02` §5) |
| Principle IDs | P1–P12 (`02` §3) |
| Lifecycle IDs | L1–L20 (`06`) |
| Workflow IDs | W1–W11 (`07`) |
| Story IDs | US-<epic>.<n> (`05`) |
| AI capability IDs | AX-* exec, AU-* everyday, AP-* platform, AE-* ecosystem (`12`) |
| Bet IDs | S*, F*, D*, C*, B* (`13`) |
| Backlog prefixes | SEC, OPS, QA, DX, ARCH, DM, ID, TEN, STN, INV, PRC, FLT, COM, FIN, EXC, NOT, CMD, PLAT, UX, A11Y, I18N, PERF, AI (`19`) |
| ADR IDs | ADR-ARCH/SEC/DM/INF/PAY/FIS/INT/AI/UX-NN (`20`) |
| 🤖 | AI touchpoint (AI proposes; humans confirm money/stock) |
| 📴 | Works offline |
| 🔒 | Segregation-of-duties / approval control |

## Project rules respected by this plan (from `AGENTS.md`)
- **Role assignment stays copy-at-assignment** (non-propagating). The plan adds an optional *role drift report* and does **not** add template→user propagation without a product decision.
- **Tenant isolation** via the Prisma extension + request context is kept and **completed** (all tenant models, explicit context), then backed by composite FKs and RLS.
- **Next.js 16 has breaking changes.** Read `node_modules/next/dist/docs/` before implementing. `node_modules` was not installed during planning, so Next-specific recommendations (Server Actions, `'use cache'`, `cacheHandlers`, `deploymentId`, `proxy.ts`) were checked against nextjs.org and must be re-verified locally after `npm ci`.

## Next steps
1. Owner reviews `01` and answers the decisions in `20` §3, especially Q-01, Q-04, Q-07 and ADR-PAY-01.
2. Start **Phase 0** (`18`): security hotfixes SEC-001..011, the Dokploy baseline and CI.
3. Import `19` into the tracker; schedule contextual research at pilot stations (`11` §9).
