# 17 — Agent Skills, MCP Servers & the AI-Assisted Delivery Workflow

> **Status:** Draft v1 · **Owner:** Eng lead · **Depends on:** `16` (quality gates) · **Feeds:** how every item in `19-backlog.md` gets built
>
> The revamp will be built largely with coding agents (Claude Code). This file covers which **skills** (SKILL.md packages), **plugins** and **MCP servers** to use, in which phase, with what guardrails. It also covers which **in-house skills** we write so agents learn OpsTrack's rules once instead of rediscovering them each session.
>
> Research date: 2026-12-22. Install counts are from skills.sh on that date. Items marked *(unverified)* could not be confirmed and must be checked before use.

---

## 1. Ground rules (read first)

1. **Supply-chain risk is real.** In 2026 a typosquatted-skill campaign stole credentials, with about 1.7M installs across one family. Trail of Bits showed that the skills.sh scanners (Gen Agent Trust Hub, Socket, Snyk) can be bypassed. Policy:
   - Read every SKILL.md, script and hidden file before installing. Prefer **official vendors** (Anthropic, Vercel, Prisma, Supabase, Microsoft, Sentry, Expo, Redis, shadcn) or **curated** sources (`claude-plugins-official`, `trailofbits/skills-curated`).
   - **Pin versions or commit SHAs.** Don't run blanket `npx skills update`. Install **per project** (`.claude/skills/` or `.agents/skills/` committed to the repo) rather than globally where possible.
   - A new skill gets a short review PR ("skill intake") before it's used on the codebase.
2. **MCP servers are privileged.** Give them least-privilege credentials (read-only DB role, scoped Dokploy API key). Never point them at **production** by default, and keep env redaction on.
3. **Framework facts live in `AGENTS.md` + bundled docs; skills hold workflows.** Vercel's evaluations found always-on AGENTS.md + bundled docs outperform "knowledge" skills. Keep AGENTS.md short and current (see §6).
4. **Skills don't replace review.** Every agent-produced PR still goes through CI (`16`), `/code-review`, and a human approval for protected paths.
5. **Remove duplication locally.** `impeccable` exists in both `~/.claude/skills` and `~/.agents/skills` with differing SKILL.md files, so they'll drift. Keep one copy, ideally vendored into the repo at a pinned version.

---

## 2. Inventory: what's already available locally

| Skill / plugin | Where | What it gives us | Use in phase |
|---|---|---|---|
| **impeccable** v4.6.0 | `~/.claude/skills`, `~/.agents/skills` | Full UI/UX system. **Operate** mode suits app UIs and dashboards. Commands: `init` (PRODUCT.md), `document` (DESIGN.md), `shape`, `extract` (tokens/components), `critique`, `audit` (a11y/perf/responsive), `polish`, `harden` (errors, i18n, edge cases), `onboard` (empty states/first-run), `clarify` (UX copy), `adapt`, `optimize`, `distill`, `layout`, `typeset`, `colorize`, `bolder`/`quieter`, `animate`, `delight`, `live`/`generate`, `doctor`. Ships subagents: finish-reviewer, documenter, asset-producer | Discovery, design system, build, QA |
| **redesign-existing-projects** | local | In-place UI upgrade without rewrite (type, colour, surfaces, states) | Frontend refactor |
| **frontend-design** | local + official plugin | Distinctive visual direction (avoid templated look) | Direction setting |
| **design-taste-frontend** | local | Art direction for **marketing pages only**; its own description says "Not for dashboards or app screens" | Public site / landing |
| **hugeicons** | repo `.agents/skills` | Correct Hugeicons usage for React **and React Native**; grep-don't-guess icon names | Icon consolidation (web + Expo) |
| **find-skills** | `~/.agents/skills` | `npx skills find/add` discovery | Ongoing |
| Synced Anthropic skills | `~/.claude/skills/synced` | `docx`, `pdf`, `xlsx`, `pptx`, `skill-creator`, `deep-research`, `docs` | Agent-produced documents; writing in-house skills |
| Built-in Claude Code skills | session | `/code-review` (effort levels, `--fix`), `/security-review`, `/simplify`, `dataviz`, `claude-api` (incl. `build-eval`, `hillclimb`, `cost-optimize`), `run`, `init`, `update-config`, `loop`, `schedule` | Review, QA, AI features, dashboards |

**Official plugins available in the registered `claude-plugins-official` marketplace (not installed yet):** `/plugin install <name>@claude-plugins-official`

| Plugin | Why it matters for OpsTrack |
|---|---|
| **code-modernization** | `/modernize-assess`, `/modernize-map`, `/modernize-extract-rules` (pulls **business rules out of code**, which is exactly what we need before rewriting dipping/sales/fleet maths), `/modernize-brief`, `/modernize-reimagine`, `/modernize-transform`, `/modernize-harden`, `/modernize-verify` (behavioural equivalence old vs new). **Best local fit for this revamp.** |
| **feature-dev** | 7-phase feature workflow (explore → clarify → architect → build → review) |
| **claude-security** | Multi-agent vuln hunt with verification; `threat-model`, `attack-surface-analysis`, `ci-review` |
| **security-guidance** | Hooks: warnings on edits, LLM diff review on Stop, commit reviewer (~25 vuln classes) |
| **pr-review-toolkit**, **code-review** | Review agents (silent-failure-hunter, type-design-analyzer, pr-test-analyzer…) |
| **mcp-server-dev** | `build-mcp-server`, `build-mcp-app`, `build-mcpb`, for the OpsTrack MCP server (AE-1 in `12`) |
| **agent-sdk-dev** | `/new-sdk-app` + verifier agents (if we use the Agent SDK for back-office agents) |
| **claude-code-setup** | Read-only recommender for hooks/skills/MCP/subagents (Day-0) |
| **hookify** | Turn markdown rules into hooks (e.g., "block `raw-client` import under `app/`") |
| Third-party in the same marketplace | `superpowers`, `mattpocock-skills`, `prisma`, `redis-development`, `sentry`, `playwright`, `context7`, `chrome-devtools-mcp`, `modern-web-guidance`, `semgrep`, `expo`, `grafana-mcp`, `resend`, `twilio-developer-kit`, `github` |

---

## 3. Recommended external skills by revamp phase

### 3.1 Discovery, product & architecture
| Skill | Install | Use it for | Popularity |
|---|---|---|---|
| mattpocock: `grill-with-docs`, `grill-me`, `domain-modeling`, `ubiquitous-language`, `to-spec`, `to-tickets`, `improve-codebase-architecture`, `tdd`, `diagnosing-bugs` | `/plugin install mattpocock-skills@claude-plugins-official` or `npx skills add mattpocock/skills --skill <name>` | Interview the product owner, model stations/tanks/trips/losses domain, produce specs and tickets from `todov1/` | grill-me 1.8M, tdd 1.4M, to-spec 948K |
| obra/superpowers: `brainstorming`, `writing-plans`, `executing-plans`, `subagent-driven-development`, `systematic-debugging`, `test-driven-development`, `verification-before-completion`, `using-git-worktrees` | `/plugin install superpowers@claude-plugins-official` | Disciplined plan→execute loop per epic | 345K–475K |
| wshobson: `architecture-decision-records`, `api-design-principles`, `kpi-dashboard-design` | `npx skills add wshobson/agents --skill <name>` | ADRs (`20`), API v1 design, exec dashboards | 20K–33K |

### 3.2 Backend & data
| Skill | Install | Use it for | Popularity |
|---|---|---|---|
| prisma/skills: `prisma-client-api`, `prisma-cli`, `prisma-upgrade-v7`, `prisma-driver-adapter-implementation`, `prisma-database-setup` | `npx skills add prisma/skills --skill <name>` | Prisma 7 + `@prisma/adapter-pg`, migrations discipline | ~490K each |
| `supabase-postgres-best-practices` | `npx skills add supabase/agent-skills --skill supabase-postgres-best-practices` | Generic Postgres: indexing, locking, connections, **RLS** (our defense-in-depth layer) | 528K |
| wshobson: `postgresql-table-design`, `sql-optimization-patterns`, `database-migration` | `npx skills add wshobson/agents --skill <name>` | Ledger tables, reporting views, safe migrations | 19K–31K |
| redis/agent-skills: `redis-core`, `redis-connections`, `redis-security`, `redis-observability` | `/plugin install redis-development@claude-plugins-official` | Moving off Upstash REST to the shared Dokploy Redis; BullMQ, rate limits | 3.6K–5.8K (official) |

### 3.3 Security
| Skill | Install | Use it for |
|---|---|---|
| `claude-security` + `security-guidance` plugins + built-in `/security-review` | marketplace | Threat model, verified findings, edit-time guardrails |
| trailofbits: `insecure-defaults`, `sharp-edges`, `differential-review`, `supply-chain-risk-auditor`, `semgrep`, `audit-context-building` | `/plugin marketplace add trailofbits/skills` | Catch insecure defaults (e.g., the rate limiter failing open), dependency audits |
| wshobson: `stride-analysis-patterns`, `auth-implementation-patterns`, `threat-mitigation-mapping` | `npx skills add wshobson/agents --skill <name>` | STRIDE over tenant/RBAC/session paths |
| getsentry `security-review`, `find-bugs` | `npx skills add getsentry/skills --skill <name>` | Diff-level review |
| better-auth/skills | `npx skills add better-auth/skills` | **Only if** ADR decides to replace custom auth (see `10`) |

### 3.4 Frontend & design system
| Skill | Install | Use it for | Popularity |
|---|---|---|---|
| `vercel-react-best-practices`, `vercel-composition-patterns`, `web-design-guidelines`, `vercel-react-view-transitions` | `npx skills add vercel-labs/agent-skills --skill <name>` | React 19/Next performance, composition, 100+ UI/a11y rules | 1.0M / 520K / 1.0M / 234K |
| Next.js workflow skills: `next-dev-loop`, `next-performance`, `next-cache-components-adoption`, `next-cache-components-optimizer`, `next-bundle-optimizer` (**needs Next 16.4+**) | `npx skills add vercel/next.js --skill <name>` | Dev loop with browser verification, Cache Components adoption | counts not shown |
| `vercel-labs/agent-browser` | `npx skills add vercel-labs/agent-browser` | Browser CLI used by `next-dev-loop` | 2.2M |
| `shadcn` + **`migrate-radix-to-base`** | `npx skills add shadcn-ui/ui` | Repo mixes `radix-ui` and `@base-ui/react`; standardise on one | 197K / 51K |
| addyosmani/web-quality-skills: `accessibility` (WCAG 2.2 AA), `core-web-vitals`, `performance`, `web-quality-audit` | `npx skills add addyosmani/web-quality-skills` | A11y + CWV audits per surface | 42K–84K |
| GoogleChrome `modern-web-guidance` | `/plugin install modern-web-guidance@claude-plugins-official` | Forms, a11y, INP from browser vendors | n/a |
| wshobson `tailwind-design-system` | `npx skills add wshobson/agents --skill tailwind-design-system` | Tokens; Tailwind v4 coverage *(unverified)* | 80.6K |

### 3.5 Testing & QA
| Skill | Install | Use it for |
|---|---|---|
| Microsoft `playwright-cli` | `npx skills add microsoft/playwright-cli` | E2E authoring + debugging (TypeScript-native) |
| `webapp-testing` (Anthropic) | `npx skills add anthropics/skills --skill webapp-testing` | Python Playwright alternative (less natural for this TS repo) |
| wshobson `e2e-testing-patterns`, `javascript-testing-patterns` | `npx skills add wshobson/agents --skill <name>` | Suite structure |
| TDD: superpowers `test-driven-development` or mattpocock `tdd` | see above | Red/green loop for money/stock maths |
| Vitest skill | *(none found)* | Write in-house if needed |

### 3.6 DevOps / Dokploy
- **No official Dokploy skill exists.** Community ones (`trfi/skills` → `dokploy-docker-compose`, `fcakyon/claude-codex-settings` → `dokploy-deploy`) have about 100 installs and scanner warnings. Read them for ideas only.
- **Recommendation:** official **Dokploy MCP** (`@dokploy/mcp`) + an **in-house `opstrack-dokploy-deploy` skill** written with `skill-creator`, encoding our runbook from `15`.
- **Docker:** no authoritative skill exists. Follow Docker's official Next.js containerize guide and capture it in the in-house skill.

### 3.7 Observability
- `sentry` plugin (bundles sentry-for-ai skills: `sentry-instrument`, `sentry-debug-issue`, `sentry-create-alert`, `sentry-otel-exporter-setup` + `mcp.sentry.dev`). Exact skill names differ between sources *(verify)*. Works with self-hosted **GlitchTip** via the Sentry SDK if the shared stack uses it.
- If the shared alerting stack is Grafana/Prometheus/Loki: `grafana-mcp` plugin + wshobson `grafana-dashboards`.

### 3.8 AI features
- **`claude-api`** (built in): models, tool use, structured outputs, caching, batches, Managed Agents, plus `build-eval`, `hillclimb`, `cost-optimize`, `latency-optimize` subcommands. **Mandatory before writing any AI code** (`12`).
- **`mcp-builder`** (`npx skills add anthropics/skills --skill mcp-builder`, 161K) + **`mcp-server-dev`** plugin for the OpsTrack MCP server. Candidate implementation: an `/api/mcp` route using Vercel's `mcp-handler` (stateless Streamable HTTP, OAuth helper). Verify the version and API before adopting *(unverified)*.
- `agent-sdk-dev` plugin, only if back-office agents adopt the Claude Agent SDK (see ADR-AI-02 in `12`).

### 3.9 Documents & reports
- Anthropic `pdf` / `xlsx` skills serve **agent-produced** documents (e.g., generating sample DSRs, test fixtures), not runtime generation.
- Runtime PDF (invoices, waybills, DSR): `trailofbits/skills-curated` → `react-pdf` (curated) for the PDF service in `08`.

### 3.10 i18n
- No official next-intl skill. Write an in-house **`opstrack-i18n`** skill (namespaces, ICU plurals, ₦/litre formatting, `ha`/`yo`/`ig`/`pcm` glossary). Use impeccable `harden` for i18n edge cases.

### 3.11 Mobile (Driver/Station apps if we go native after the PWA)
- `expo` plugin / `npx skills add expo/skills` (`expo-router`, `expo-data-fetching`, `expo-ui`, `eas-workflows`, `eas-update`), `vercel-react-native-skills` (319K), `hugeicons` (RN support).

---

## 4. MCP servers for the dev workflow

| Server | Install | Scope / guardrail |
|---|---|---|
| **Next.js DevTools** | `.mcp.json`: `{"next-devtools":{"command":"npx","args":["-y","next-devtools-mcp@latest"]}}` | Dev only. Reads `/_next/mcp` (errors, routes, compilation issues, logs) |
| **Dokploy** (official) | `claude mcp add dokploy-mcp -- npx -y @dokploy/mcp` with `DOKPLOY_URL`, `DOKPLOY_API_KEY`, `DOKPLOY_TOOL_PRESET=deploy`, `DOKPLOY_REDACT_ENV=true` | **Staging API key only** by default; Windows needs a `cmd /c` wrapper |
| **Prisma** | `/plugin install prisma@claude-plugins-official` or `claude mcp add prisma-local -- npx -y prisma mcp` | Local/dev DB only |
| **Postgres MCP Pro** (crystaldba) | `claude mcp add postgres -e DATABASE_URI=... -- uvx postgres-mcp --access-mode=restricted` | Read-only role, dev/staging only (EXPLAIN, index advice). Needs Python 3.12+ or Docker on Windows *(verify)* |
| **shadcn** | `npx shadcn@latest mcp init --client claude` | Registry browse/install (repo already has the `@mapcn` registry) |
| **Playwright** | `/plugin install playwright@claude-plugins-official` | E2E authoring |
| **Chrome DevTools** | `/plugin install chrome-devtools-mcp@claude-plugins-official` | Perf traces, INP on Station App |
| **Context7** | `/plugin install context7@claude-plugins-official` | Up-to-date docs for non-Next libs (BullMQ, next-intl, Prisma 7) |
| **Sentry / GlitchTip** | sentry plugin or `claude mcp add --transport http sentry https://mcp.sentry.dev/mcp` | Prod error triage (read-only) |
| **Redis** | `uvx --from redis-mcp-server@<pinned> redis-mcp-server --url redis://...` | Dev/staging only |
| **GitHub** | `/plugin install github@claude-plugins-official` | PRs/issues |

Commit a project-level `.mcp.json` with **dev-safe** servers only (Next DevTools, shadcn, Context7, Playwright). Keep the Dokploy/Postgres/Redis servers in user-level config with personal scoped keys.

---

## 5. In-house skills to write (highest leverage)

Write these with `skill-creator` (or superpowers `writing-skills`) in `.claude/skills/` (committed). Each must have tests/examples and a CODEOWNER.

| Skill | Purpose | Contents |
|---|---|---|
| **`opstrack-domain`** | Domain glossary and invariants | PMS/AGO/DPK/LPG, dipping, waybill, landed cost, supplier type LOCAL/DEPOT attribution rules, INV-1…INV-10 from `16`, lifecycle diagrams from `06` |
| **`opstrack-tenant-isolation`** | Never leak data across tenants | Prisma extension + `enterContext` + page context rules, `raw-client` ban in `app/`, RLS policy pattern, isolation test template |
| **`opstrack-rbac`** | Permission model v2 | Permission catalogue, copy-at-assignment rule (AGENTS.md), SoD rules, how to add a permission + test |
| **`opstrack-money-and-ledger`** | Correct money handling | Decimal-only arithmetic (no `z.coerce.number()` for money), ledger posting API, reversal pattern, idempotency keys, period locks |
| **`opstrack-api-route`** | Uniform route handlers | Guard → validate (Zod) → domain service → audit → respond; error mapping; pagination; tests to add |
| **`opstrack-ui-patterns`** | Consistent screens | Page shell, DataTable usage, forms (RHF+Zod), empty/loading/error states, mobile Station App patterns, one icon set |
| **`opstrack-i18n`** | Localisation | next-intl namespaces, ICU, ₦/L/date formatting (Africa/Lagos), translation workflow |
| **`opstrack-migrations`** | Safe schema change | `prisma migrate dev` only, expand→migrate→contract, squawk rules, backfill jobs |
| **`opstrack-dokploy-deploy`** | Deploy runbook | Image build in CI, Dokploy API deploy, `migrate deploy` release step, health checks, rollback, env catalogue |
| **`opstrack-ai-feature`** | AI feature recipe | Gateway usage, semantic tool template, eval-first workflow, cost/budget, audit, PII redaction |

Turn the hardest rules into **hooks** with `hookify` (e.g., block `import ... raw-client` under `app/`, block `prisma db push` in scripts, block `z.coerce.number()` in money schemas, warn on new model with `tenantId` not in `scoped-models.ts`).

---

## 6. AGENTS.md / CLAUDE.md upgrade

Current `AGENTS.md` holds two good rules (copy-at-assignment, tenant isolation) and a Next.js warning. Expand it, keeping it concise (< 150 lines):
- Stack and versions (Next 16.x, React 19.2, Prisma 7 + adapter-pg, Tailwind v4, shadcn **one** primitive lib, **one** icon lib).
- Commands: `check`, `test`, `test:int`, `e2e`, `db:migrate:dev`, `db:migrate:deploy`.
- Architecture map (module boundaries from `08`), where domain logic lives (`lib/domain/**`, not route handlers).
- Hard rules: tenant isolation, money via Decimal + ledger, no `db push`, audit on every mutation, i18n for every string, a11y DoD.
- Pointers to in-house skills and to `todov1/`.
- Note: after `npm ci`, read `node_modules/next/dist/docs/` for framework APIs. Newer Next releases (16.3+) can manage an AGENTS.md block automatically, so plan the Next upgrade (see `18`, Phase 0).

---

## 7. Skill-driven delivery workflow (per phase)

```mermaid
flowchart TD
  S0[Day 0 Setup\nclaude-code-setup · install pinned skills/plugins\nwrite in-house skills · hookify guardrails · .mcp.json] --> S1
  S1[Discovery\ncode-modernization: assess/map/extract-rules\nimpeccable: init/document/critique/audit\nclaude-security: threat-model] --> S2
  S2[Product definition\nmattpocock: grill-with-docs, domain-modeling, to-spec, to-tickets\nsuperpowers: brainstorming, writing-plans\nwshobson: ADRs] --> S3
  S3[Backend & data\nprisma skills · postgres best practices · redis skills\nsuperpowers TDD · Postgres MCP EXPLAIN] --> S4
  S4[Frontend\nimpeccable extract → tokens · shadcn + migrate-radix-to-base · hugeicons\nvercel composition/react best practices · next-dev-loop\nimpeccable shape/harden/clarify/onboard/polish · dataviz] --> S5
  S5[AI layer\nclaude-api build-eval → implement → hillclimb\nmcp-builder + mcp-server-dev] --> S6
  S6[QA & review\nplaywright-cli · web-quality accessibility/CWV\n/code-review · pr-review-toolkit · /security-review · trailofbits differential-review\ncode-modernization verify] --> S7
  S7[Deploy & operate\nopstrack-dokploy-deploy skill + Dokploy MCP staging\nsentry/grafana plugins] --> S1
```

### Per-epic recipe (what an agent session looks like)
1. `superpowers:brainstorming` on the backlog item → `superpowers:writing-plans` → plan committed under `docs/plans/`.
2. `/modernize-extract-rules` on the legacy code being replaced; write characterisation tests first.
3. Implement with `superpowers:test-driven-development` + in-house skills auto-loaded by description.
4. `next-dev-loop` / Playwright MCP to verify UI; impeccable `audit` + `harden` on touched screens.
5. `/code-review --fix` → `/security-review` → `/modernize-verify` for behavioural equivalence.
6. Open PR; CI from `16` must pass; human approval on protected paths.

---

## 8. Backlog seeds
`DX-001` skill intake policy + pinned versions in repo · `DX-002` dedupe local impeccable copies · `DX-003` install official plugins (code-modernization, security-guidance, claude-security, pr-review-toolkit, mcp-server-dev, superpowers, mattpocock-skills, prisma, playwright, context7) · `DX-004` project `.mcp.json` (dev-safe) · `DX-005..014` write the 10 in-house skills · `DX-015` hookify guardrails · `DX-016` AGENTS.md rewrite · `DX-017` Dokploy MCP with staging-scoped key · `DX-018` Next upgrade evaluation (16.3+/16.4+ for managed AGENTS.md and bundle optimizer).

---

## 9. Sources
skills.sh pages: [leaderboard](https://skills.sh/), [vercel-labs/agent-skills](https://skills.sh/vercel-labs/agent-skills), [anthropics/skills](https://skills.sh/anthropics/skills), [obra/superpowers](https://skills.sh/obra/superpowers), [mattpocock/skills](https://skills.sh/mattpocock/skills), [prisma/skills](https://skills.sh/prisma/skills), [supabase postgres best practices](https://skills.sh/supabase/agent-skills/supabase-postgres-best-practices), [shadcn](https://skills.sh/shadcn/ui/shadcn), [trailofbits/skills](https://skills.sh/trailofbits/skills), [getsentry/skills](https://skills.sh/getsentry/skills), [expo/skills](https://skills.sh/expo/skills), [redis/agent-skills](https://skills.sh/redis/agent-skills), [addyosmani/web-quality-skills](https://skills.sh/addyosmani/web-quality-skills), [wshobson/agents](https://skills.sh/wshobson/agents), [microsoft/playwright-cli](https://skills.sh/microsoft/playwright-cli), [pbakaus/impeccable](https://skills.sh/pbakaus/impeccable), [trfi dokploy-docker-compose](https://skills.sh/trfi/skills/dokploy-docker-compose).
Vendor docs: [Vercel agent skills](https://vercel.com/docs/agent-resources/skills), [Next.js AI agents guide](https://nextjs.org/docs/app/guides/ai-agents), [Next.js MCP guide](https://nextjs.org/docs/app/guides/mcp), [Dokploy MCP](https://github.com/Dokploy/mcp), [vercel/mcp-handler](https://github.com/vercel/mcp-handler), [Sentry agent skills](https://docs.sentry.io/ai/agent-skills), [prisma/claude-plugin](https://github.com/prisma/claude-plugin), [crystaldba/postgres-mcp](https://github.com/crystaldba/postgres-mcp), [redis/mcp-redis](https://github.com/redis/mcp-redis), [shadcn MCP](https://ui.shadcn.com/docs/mcp), [GoogleChrome modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance), [claude-plugins-official](https://github.com/anthropics/claude-plugins-official), [trailofbits/skills-curated](https://github.com/trailofbits/skills-curated), [Docker Next.js guide](https://docs.docker.com/guides/nextjs/containerize/).
Supply chain: [Trail of Bits: the sorry state of skill distribution](https://blog.trailofbits.com/2026/06/03/the-sorry-state-of-skill-distribution/), [TechRadar: malicious AI skills](https://techradar.com/pro/security/experts-warn-malicious-ai-skills-are-hitting-more-victims-than-ever-with-one-family-amassing-1-7-million-downloads), [Socket: supply-chain security for skills](https://socket.dev/blog/socket-brings-supply-chain-security-to-skills).
