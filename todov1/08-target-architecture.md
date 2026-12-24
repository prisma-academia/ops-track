# 08 — Target Architecture

> **Status:** Draft v1 · **Depends on:** `03`, `04` (AG-*), `06`, `07` · **Feeds:** `09`, `14`, `15`, `16`, `19` (`ARCH-*`)
>
> **Decision in one line:** keep **one Next.js codebase deployed as two processes (web + worker)** and make it a **modular monolith** with explicit bounded contexts, domain services, state machines, a double-entry ledger, a transactional outbox, and a versioned API for mobile and partners. **No microservices.** The team size and domain coupling don't justify them, and Dokploy's shared services (Postgres, Redis, notifications, alerting) already provide the infrastructure seams.

---

## 1. Architecture principles

1. **Domain first, framework second.** Business rules live in `lib/domain/**` as plain TypeScript, with no Next.js imports, testable without HTTP or a browser.
2. **Thin edges.** Route handlers, Server Actions and pages only parse/authorise/call a service/serialise. Components never compute money or volume.
3. **One write path per fact.** E.g., only `PriceService` writes prices; only `LedgerService` writes journals; only state machines change status.
4. **Transactions own invariants.** Each command runs in one DB transaction with row locks/optimistic versions; events are written to the outbox **in the same transaction**.
5. **Async by default for side effects.** Notifications, webhooks out, AI, reports and read-model refresh go through the worker.
6. **Tenant context is explicit, mandatory and enforced three times** (app, schema, DB) (`10` §2.3).
7. **Contracts are versioned.** Mobile/partners use `/api/v1` with OpenAPI; breaking changes need a new version.
8. **Strangler migration.** New modules replace old routes incrementally behind feature flags; no big-bang rewrite.

---

## 2. Logical view

```mermaid
flowchart TB
  subgraph Edge["Edge (web process)"]
    PX[proxy.ts: host routing, CSP nonce, coarse auth redirect]
    UI[App Router pages: server components first; client islands]
    SA[Server Actions: web forms only]
    API[/api/v1/* route handlers: mobile, partners, MCP/]
    WH[/api/webhooks/*: verify → enqueue/]
  end
  subgraph App["Application layer (shared by web & worker)"]
    DR[defineRoute / defineAction: auth, scope, zod, idempotency, rate-limit, audit, envelope]
    CMD[Command handlers]
    QRY[Query handlers / read models]
  end
  subgraph Domain["Domain layer: lib/domain/*"]
    BC1[identity & access]
    BC2[tenancy & entitlements]
    BC3[station ops: StationDay, TankSession, Tender, Variance]
    BC4[inventory: Stock ledger, Receipt, Transfer]
    BC5[pricing]
    BC6[fleet: Order, Dispatch, Trip, Delivery, Settlement]
    BC7[commercial: Client accounts, Dispense, Billing, Collections]
    BC8[finance: Ledger, Periods, Bank recon, Tax]
    BC9[exceptions & workflow]
    BC10[notifications]
    BC11[ai: gateway, semantic tools, proposals]
    BC12[compliance: documents, calibration, e-invoice]
  end
  subgraph Infra["Infrastructure adapters"]
    REPO[Repositories: Prisma (tenant-bound)]
    OUT[Outbox writer]
    CACHE[Redis cache]
    Q[BullMQ producers]
    STO[Object storage: presign]
    EXTA[Paystack · Notification service · Anthropic · Bank import · NRS APP]
  end
  subgraph Worker["Worker process"]
    RELAY[Outbox relay]
    JOBS[Processors: notifications, webhooks-in, reports, ai, recon, schedulers]
    RM[Read-model projectors]
  end
  PX --> UI --> SA --> DR
  API --> DR
  WH --> Q
  DR --> CMD --> Domain
  DR --> QRY
  Domain --> REPO
  Domain --> OUT
  QRY --> CACHE
  QRY --> REPO
  OUT -.-> RELAY --> JOBS
  JOBS --> Domain
  JOBS --> EXTA
  RM --> REPO
```

### Bounded contexts and ownership

| Context | Aggregates (roots) | Owns tables (target) | Publishes | Consumes |
|---|---|---|---|---|
| Identity & access | User, Device, Session, Role, Grant | users, devices, sessions, roles, grants | `UserOffboarded`, `GrantChanged` | `TenantSuspended` |
| Tenancy & entitlements | Tenant, Entitlement, Policy | tenants, entitlements, tenant_policies | `TenantProvisioned/Suspended/…` | `SubscriptionPaid` |
| Station ops | StationDay, TankSession, NozzleShift, Tender | station_days, tank_sessions, meter_readings, tenders | `StationDay*`, `Tender*`, `VarianceDetected` | `PriceEffective`, `ReceiptReconciled`, `FuelDispensed` |
| Inventory | StockLedger, Receipt, Transfer, StockCount | stock_movements, receipts, transfers | `ReceiptReconciled/Disputed`, `StockAdjusted` | `TripArrived`, `StationDayApproved` |
| Pricing | PriceChange | price_changes, price_points | `PriceEffective` | — |
| Fleet | Order, Trip (+legs), Delivery, Settlement | orders, trips, trip_legs, deliveries, settlements | `Trip*`, `TripSettled` | `ReceiptReconciled` |
| Commercial | ClientAccount, Vehicle, Driver, Authorisation, Invoice | client_accounts, client_vehicles, fuel_authorisations, invoices | `FuelDispensed`, `InvoiceIssued/Paid` | `PaymentReceived` |
| Finance | Journal, Account, Period, BankStatement, Payment | ledger_accounts, journals, journal_lines, periods, bank_lines, payments | `PaymentReceived/Posted`, `PeriodClosed` | all money events |
| Exceptions | Exception | exceptions, exception_events | `Exception*` | `VarianceDetected`, `ReceiptDisputed`, `AiSignal` |
| Notifications | Message, Delivery, Preference | notification_* | — | all events (subscription rules) |
| AI | Interaction, Insight, Extraction, Proposal | ai_* | `AiSignal`, `ProposalCreated` | facts/read models |
| Compliance | Document, Calibration, EInvoice | documents, calibrations, einvoice_submissions | `DocumentExpiring/Expired` | `InvoiceIssued` |

**Rule:** a context writes only its own tables. Cross-context effects happen via **domain events** (async) or a **published service interface** (sync, same transaction, used sparingly: e.g., `LedgerService.post()` is called synchronously by every money-moving command so the journal commits atomically with the business change).

---

## 3. Code organisation (target)

```
app/                         # Next.js routes only (thin)
  (platform)/ admin/ c/ api/v1/ api/webhooks/ api/internal/
lib/
  domain/
    station/{day,session,tender,variance}/   # entities, machine.ts, service.ts, policies.ts, events.ts, *.test.ts
    inventory/ pricing/ fleet/ commercial/ finance/ exceptions/ tenancy/ identity/ compliance/ ai/
  app/                       # application layer
    define-route.ts define-action.ts idempotency.ts envelope.ts errors.ts scope.ts
  infra/
    db/ (client, tenant-context, rls, repositories/*)  outbox/  queue/  cache/  storage/  paystack/  notify/  anthropic/  logger/  telemetry/
  shared/ (money.ts, time.ts (Africa/Lagos business dates), ids.ts, result.ts, zod-money.ts)
worker/
  index.ts  relay.ts  processors/*  schedulers.ts  projectors/*
components/  (design-system/*, features/*)  # no business maths
```

Lint guardrails (ESLint `no-restricted-imports` + dependency-cruiser):
- `lib/domain/**` cannot import `next/*`, `react`, `@/app/**`, or `lib/generated/prisma` directly (only via repository interfaces).
- `components/**` cannot import `lib/domain/**/service` (only DTO types and formatters).
- `app/api/**` cannot import `prisma` directly; it must call services.
- Ban `findUnique({ where: { id } })` on tenant models outside repositories (custom lint rule).

---

## 4. Request pipeline: `defineRoute` / `defineAction`

```ts
// illustrative shape, not final code
export const POST = defineRoute({
  auth: "tenant",                       // platform | tenant | client | partner | public | webhook
  module: "STATION",
  permission: "station.day:submit",
  scope: ({ params }) => ({ stationId: params.id }),   // checked against actor's org/station scopes
  body: SubmitDayBody,                  // zod; money via zMoney (string → Decimal)
  idempotent: true,                     // requires Idempotency-Key for mobile/partners
  rateLimit: "write",
  csrf: "auto",                         // cookie sessions → required; bearer → skipped
  handler: async ({ actor, scope, body, tx }) => stationDay.submit(scope.stationId, body, actor),
});
```

The wrapper:
1. Resolves the actor from the session (cookie or Bearer). Session ids are stored hashed.
2. Checks tenant entitlements (status, module, trial/maintenance).
3. Evaluates permission + scope + SoD preconditions.
4. **Runs the handler inside `runWithContext({tenantId, actor, scopes, requestId})` and a DB transaction** that sets `SET LOCAL app.tenant_id` (RLS).
5. Applies idempotency: `(tenantId, key, route)` stored with the response hash; a replay returns the stored response; a conflicting body returns 422.
6. Maps errors (Domain → 4xx with code; Prisma P2002 → 409; P2025 → 404; unknown → 500 with requestId).
7. Returns one envelope: `{ data, meta? }` or `{ error: { code, message, details?, requestId } }`.
8. Emits a structured log line and trace span; audit via outbox in the same transaction.

Server Actions use `defineAction` with the same semantics, for web-only forms.

---

## 5. State machines

A small typed helper (no external library):

```ts
const stationDayMachine = machine<StationDay, StationDayStatus>({
  Open:       { startClose: { to: "Closing",   perm: "station.day:operate" } },
  Closing:    { cancel:     { to: "Open" },
                submit:     { to: "Submitted", guard: allTanksClosed.and(tendersEntered), effects: [computeVariance, raiseExceptions], event: "StationDaySubmitted" } },
  Submitted:  { pickUp:     { to: "UnderReview", perm: "station.day:approve" } },
  UnderReview:{ approve:    { to: "Approved", perm: "station.day:approve", sod: notSameAs("submittedBy"), guard: noBlockingExceptions, effects: [postJournals, postStock], event: "StationDayApproved" },
                return:     { to: "ReturnedForFix", requireReason: true } },
  /* ... */
});
```

- `transition(aggregate, action, ctx)` locks the row (`SELECT … FOR UPDATE`) or checks `version`, validates, runs effects in the same transaction, appends to `state_transitions`, and writes outbox events.
- Contract tests are generated from the table (`06` implementation notes).

---

## 6. Events, outbox & worker

```mermaid
sequenceDiagram
  participant H as Command handler (web)
  participant DB as Postgres
  participant RL as Outbox relay (worker)
  participant Q as BullMQ (Redis)
  participant P as Processors
  H->>DB: BEGIN; business writes; journal lines; INSERT outbox_events; COMMIT
  RL->>DB: SELECT … FROM outbox_events WHERE published_at IS NULL ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 100
  RL->>Q: add jobs per subscriber (jobId = eventId:subscriber → dedupe)
  RL->>DB: UPDATE outbox_events SET published_at = now()
  Q->>P: notifications · projectors · ai · webhooks-out · search index
  P->>DB: idempotent updates (processed_events table keyed by eventId+subscriber)
```

- **Event envelope:** `{ id (ULID), type, version, tenantId, aggregateType, aggregateId, occurredAt, actor, payload, correlationId, causationId }`.
- **Delivery guarantee:** at-least-once; consumers are idempotent (`processed_events`).
- **Ordering:** per aggregate (relay orders by id; processors use BullMQ group keys per aggregate when ordering matters).
- **Outbound webhooks** for partners/integrators (AE-2): signed (HMAC), retried with backoff, per-subscription delivery log.
- **Scheduled jobs:** BullMQ Job Schedulers (`tz: Africa/Lagos`) replace cron routes (`15` §8).

---

## 7. API strategy

| Surface | Consumers | Style | Auth | Notes |
|---|---|---|---|---|
| Server Actions + RSC | Web UI | Internal | Cookie session + CSRF (built into actions) | Never called by mobile |
| `/api/v1/*` | Expo app, Station App PWA, driver app, partners | REST/JSON, OpenAPI 3.1 generated from zod (`zod-to-openapi`) | Bearer access + refresh (devices); partner OAuth client credentials (later) | Cursor pagination; `Idempotency-Key`; `If-Match` with `version` for optimistic concurrency; `X-Request-Id` |
| `/api/webhooks/*` | Paystack, WhatsApp BSP, notification service, bank aggregator | Provider-specific | HMAC/signature | Verify → store `webhook_events` (unique provider+eventId) → enqueue → 200 |
| `/api/mcp` (later) | Claude / MCP clients | MCP Streamable HTTP | OAuth 2.1 | Read-only semantic tools (`12` AE-1) |
| `/api/internal/*` | Worker → web (rare) | REST | mTLS/shared secret on the internal network only | Prefer shared library calls in the worker instead |

**Legacy routes** (`/api/tenant/**`) remain during the migration and are progressively re-implemented on the new services, with the same paths where the mobile app depends on them, until the app moves to `/api/v1`. A **compat test suite** pins the current mobile contract before refactors.

---

## 8. Offline-first sync protocol (Station App & Driver App)

- **Commands, not state sync.** The device queues **commands** (`OpenDay`, `RecordMeter`, `CaptureTender`, `RecordDip`, `SubmitDay`, `CheckIn` …), each with a client ULID, an `Idempotency-Key`, `occurredAt` (device clock + server-skew correction), and `expectedVersion` where relevant.
- `POST /api/v1/sync/commands` accepts an ordered batch and returns a per-command result (`applied | duplicate | conflict | rejected` with reason). Conflicts become **exceptions** for a human, never silent overwrites.
- **Pull:** `GET /api/v1/sync/changes?since=cursor&scope=station:{id}` returns reference data (prices, tanks, nozzles, assignments, client allowances) and the statuses of the device's own records.
- **Evidence uploads** (photos) go separately via presigned POST, with retry; commands reference `evidenceKey`, and the server verifies the object exists before final approval, not at capture.
- **Clock & time:** server stamps `receivedAt`; business date derives from `occurredAt` in the station timezone, within an allowed skew window. Outside the window → exception.
- **Device security:** enrolled device, PIN user switching, encrypted local store (SQLite with SQLCipher on Expo; IndexedDB + WebCrypto for the PWA), remote wipe on offboard.

**ADR-ARCH-02 (mobile codebase):** bring the Expo app into a **monorepo** (`apps/web`, `apps/mobile`, `packages/domain-contracts`, `packages/ui-tokens`) so contracts, zod schemas and types are shared. Alternative: keep separate repos and publish a generated SDK package. **Recommendation: monorepo** (Turborepo or npm workspaces).

---

## 9. Data access & tenancy implementation

- **Repositories per aggregate** receive the transaction client already bound to the tenant (`SET LOCAL app.tenant_id`) and actor scopes, so they can't be called without context.
- The Prisma extension stays as the **app wall**. Its model list is **generated from the DMMF** (every model with `tenantId`) and verified in CI.
- **Composite FKs** `(tenantId, id)` on every tenant-owned child relation (schema wall).
- **RLS policies** on tenant tables (DB wall), rolled out per context with perf tests.
- **Raw SQL** only in repositories/read-model projectors via a reviewed `sql` tag helper that always includes the tenant predicate. The extended client keeps blocking `$queryRawUnsafe`.
- **Platform access:** `asPlatform(reason, fn)` only in the worker/platform routes, using the `opstrack_platform` DB role; audited.

---

## 10. Caching & read models

| Data | Strategy | Invalidation |
|---|---|---|
| Tenant by slug/host, entitlements, policies | request memo (`cache()` in RSC; per-request map in route handlers) + Redis 5 min | `Tenant*` events |
| Actor grants/scopes | Redis 5 min per user | `GrantChanged`, `UserOffboarded` |
| Prices effective per station/product | Redis until next effective time | `PriceEffective` |
| Command Center KPIs | **read model tables** (`kpi_daily_station`, `kpi_daily_tenant`, `order_pnl_snapshot`, `trip_settlement`) updated by projectors | events; nightly rebuild job |
| Reports | read models + export jobs | — |
| Marketing pages | static / `'use cache'` with revalidate | deploy |

Next.js `cacheHandlers` backed by Redis is optional and **deferred**: most pages are per-tenant dynamic. If adopted, every key includes `tenantId`.

---

## 11. Frontend architecture (summary; details in `11`)

- **Server-first**: pages fetch via query handlers in RSC; client components only for interaction islands.
- **Feature folders** under `components/features/<context>`; design-system primitives in `components/ds`.
- Kill the 1,000–1,500-line client managers by splitting into RSC page + small interactive islands + Server Actions.
- **One icon set** (lucide), **one map lib** (MapLibre), shadcn on Radix only. Remove `@base-ui/react`, tabler, hugeicons and leaflet after migration.
- **Surfaces:** Platform Console, Command Center (exec), Back Office (finance/ops), Station App (PWA + Expo), Fleet Desk, Driver (WhatsApp + PWA), Partner Portal, Client Portal (`02` §4).

---

## 12. Cross-cutting concerns

| Concern | Decision |
|---|---|
| Money | `Decimal` in DB (`numeric(18,2)` for amounts, `numeric(18,4)` for unit prices, `numeric(14,3)` for litres); `Money` value object in TS (decimal.js) with banker's rounding at defined points; zod `zMoney` parses strings |
| Time | Store UTC `timestamptz`; **business date** columns (`date`) computed in the station/tenant timezone at write time; `lib/shared/time.ts` is the only place that computes "today" |
| IDs | ULIDs for new tables (sortable, offline-friendly); keep existing cuid/uuid |
| Validation | zod 4 schemas shared with mobile via `packages/domain-contracts` |
| Errors | `DomainError(code, httpStatus, message, details)`; codes catalogued for i18n |
| Logging/telemetry | pino with context + redaction; OTel traces; metrics (`14`) |
| Feature flags | `TenantEntitlement.flags` + platform-level kill switches; evaluated server-side; exposed to client via RSC props |
| Files | S3-compatible; private evidence bucket; presigned POST/GET; keys stored; antivirus scan job optional |
| Search | Postgres `pg_trgm` + full-text for records search; vector search only if AI help/SOP needs it (pgvector) |

---

## 13. Migration path (strangler, aligned with `18`)

1. **Phase 0:** hotfixes (`10` §0), Dokploy baseline (`15`), CI (`16`), tenant guard completion, contract tests for the mobile app.
2. **Phase 1 (foundation):** `defineRoute`, repositories, outbox + worker, ledger core, money/time primitives, state-machine helper, RLS on new tables, entitlements. Build new modules **beside** old ones.
3. **Phase 2 (core workflows):** StationDay + tender + variance (behind a per-station flag; dual-run for 2–4 weeks with a comparison report), receipts, pricing, settlement, client accounts/billing. Migrate data (`09` §8), switch flags, retire legacy routes.
4. **Phase 3:** AI gateway and features on top of events/read models; WhatsApp channel.
5. **Phase 4:** partner portals, MCP server, integrations (ATG, bank feeds, NRS).

**Dual-run rule:** for any money/volume flow being replaced, run old and new calculations in parallel and publish a **diff report** per station-day/trip until the diff is explained or zero for N consecutive days.

---

## 14. Architecture decision records (to file in `docs/adr/`)

| ADR | Decision | Status |
|---|---|---|
| ADR-ARCH-01 | Modular monolith (web + worker), not microservices | Proposed |
| ADR-ARCH-02 | Monorepo with the Expo app and shared contracts | Proposed (needs mobile repo access) |
| ADR-ARCH-03 | Transactional outbox + BullMQ; at-least-once + idempotent consumers | Proposed |
| ADR-ARCH-04 | Double-entry ledger as the money source of truth | Proposed |
| ADR-ARCH-05 | Commands-based offline sync protocol | Proposed |
| ADR-ARCH-06 | `/api/v1` with OpenAPI generated from zod; Server Actions for web | Proposed |
| ADR-SEC-01 | Keep custom auth, hardened (no auth vendor) | Proposed |
| ADR-SEC-02 | Three-wall tenancy incl. Postgres RLS | Proposed |
| ADR-DM-01..03 | See `09` | Proposed |
| ADR-INF-01..02 | Hosting region / platform host naming (`15`, `20`) | Open |
| ADR-AI-01..02 | See `12` | Open |
