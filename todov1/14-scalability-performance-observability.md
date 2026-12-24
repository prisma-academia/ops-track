# 14 — Scalability, Performance & Observability

> **Status:** Draft v1 · **Depends on:** `03` audit, `08` architecture, `09` read models, `15` deployment · **Feeds:** `16` (perf tests), `19` (`PERF-*`, `OBS-*`)

---

## 1. Service level objectives (initial)

| SLI | SLO | Measurement |
|---|---|---|
| Web availability (ready probe + synthetic login) | 99.9% monthly | Uptime Kuma/Gatus |
| API p95 latency, list/read endpoints | < 300 ms | OTel histogram per route |
| API p95 latency, commands (writes) | < 600 ms | OTel |
| Command Center first load (exec, 4G) | LCP < 2.5 s, INP < 200 ms | RUM (web-vitals → OTel) |
| Station App capture screens (mid-range Android, 3G-Fast) | TTI < 4 s first visit, < 1.5 s repeat (cached shell) | RUM + Lighthouse CI |
| Sync API (`/api/v1/sync/commands`) p95 | < 800 ms for a 50-command batch | OTel |
| Notification delivery (event → provider accepted) | p95 < 60 s, 99.5% success | queue metrics |
| Morning Brief delivered by | 07:15 WAT for ≥ 99% tenants | job metrics |
| Error rate (5xx) | < 0.5% of requests | logs/metrics |
| Data freshness, read models | < 2 min after event | projector lag metric |

Error budget policy: if the 30-day budget is burned more than 50% by mid-month, feature work pauses for reliability fixes.

---

## 2. Capacity model (planning assumptions)

| Driver | Year-1 target | Year-3 stretch |
|---|---|---|
| Tenants | 150 | 1,000 |
| Stations | 1,500 | 15,000 |
| Trucks | 1,000 | 8,000 |
| Active users/day | 6,000 | 50,000 |
| Station days/year | ~550k | ~5.5M |
| Tenders/year (~40/day/station) | ~22M | ~220M |
| Journal lines/year (~6 per tender + day postings) | ~150M | ~1.5B |
| Stock movements/year | ~3M | ~30M |
| Evidence images/year (~15/station-day) | ~8M (≈ 2.4 TB at 300 KB) | ~80M |

**Implications:**
- `journal_lines`, `tenders`, `stock_movements`, `audit_events`, `outbox_events`, `notification_deliveries`: **monthly partitions** from day one for the new tables. That's cheap to do early and painful later.
- Evidence images: client-side compression (WebP, max 1600 px, ~200–300 KB) and S3 lifecycle tiers; thumbnails generated in the worker.
- Postgres on shared infrastructure: the connection budget (`15` §6) and query discipline matter more than raw size. Year 3 likely needs a dedicated Postgres for OpsTrack or a read replica for reporting/AI.

---

## 3. Known hotspots to fix (from the audit)

| # | Hotspot | Evidence | Fix | Pri |
|---|---|---|---|:-:|
| H-1 | Sales reports page loads **every** sales log for the tenant with nested closings; `Math.min(...array)` (stack risk) | `app/admin/(station)/.../sales-reports/page.tsx:22-82` | cursor pagination + date range required + `kpi_station_day` read model | P0 |
| H-2 | Dippings page loads all sessions, legacy dips and waybill dips | `dippings/page.tsx:25-87` | paginate by station/date; drop legacy after migration | P1 |
| H-3 | Fleet P&L report loads every order with nested transports/deliveries/transactions | `fleet-pnl-report/page.tsx:12-35` | `order_pnl_snapshot` read model | P0 |
| H-4 | Fleet overview ~17 parallel queries incl. every transport ever and every unpaid delivery | `_data/fleet-overview.ts:232-380` | `kpi_tenant_day` + targeted aggregates | P1 |
| H-5 | Payments page loads every transaction for totals | `payments/page.tsx:58` | SQL aggregates + pagination | P1 |
| H-6 | Station ledger recomputed from all logs on each sale create | `lib/sales/payments.ts:153` | ledger balances (incremental) | P1 |
| H-7 | 3–4 identical `tenant.findUnique({slug})` per render + session lookup on a second pool | `lib/tenant/page-metadata.ts:11`, `lib/i18n/locale.ts:42`, `resolve-context.ts` | request memo + Redis cache; single pool | P0 |
| H-8 | Landing page: 4 cross-tenant `count()` + partner logos on every hit, uncached | `app/page.tsx:6-12` | static/`'use cache'` with hourly revalidate; opt-in partners | P0 |
| H-9 | Platform overview loads every `createdAt` into memory; activity endpoint runs 3–4 full COUNTs | `lib/platform/overview.ts:72-134`, `api/platform/activity-logs/route.ts:97-150` | date-bucket SQL; estimated counts; indexes | P1 |
| H-10 | Notifications sent sequentially inside the request | `lib/notifications/dispatch.ts:202-248` | outbox → worker fan-out with concurrency limits | P0 |
| H-11 | `/upload/direct` buffers the entire body before checking size | `upload/direct/route.ts:30-64` | presigned POST; Traefik body limit | P0 |
| H-12 | Order detail silently truncates to 100 transports | `orders/[id]/page.tsx:25` | snapshot + pagination with totals | P1 |
| H-13 | Giant client components (1,000–1,563 lines) ship large JS bundles | `transport-details-manager.tsx` etc. | RSC split + islands (`11`) | P1 |
| H-14 | Every route dynamic (root layout reads `headers()` for locale) | `app/layout.tsx`, `lib/i18n/locale.ts` | locale from tenant/user in segment layouts; static marketing | P2 |

---

## 4. Database performance practices

- **Query rules** (enforced in code review via the `opstrack-api-route` skill, `17`):
  1. Every list endpoint is paginated (cursor on `(businessDate, id)` or `(createdAt, id)`), with a max page size of 100.
  2. No N+1: use `include`/`select` deliberately or batch loaders.
  3. Aggregates happen in SQL (or read models), never in JS over full tables.
  4. Every query on a tenant table filters by `tenantId` first, matching a composite index.
- **Index review** per release using `pg_stat_statements` top-N and `EXPLAIN (ANALYZE, BUFFERS)` in staging on production-like data. Postgres MCP Pro (`17`) helps in development.
- **Timeouts:** `statement_timeout` 5 s for web (via the connection role), 60 s for the worker, plus `idle_in_transaction_session_timeout` 10 s.
- **Locks:** short transactions; `SELECT … FOR UPDATE` only on aggregate roots; `SKIP LOCKED` for queues/outbox.
- **Partitioning** (`09` §7) and `BRIN` indexes on time columns of append-only partitions.
- **Reporting/AI reads:** `opstrack_ro` role; later a read replica. AI semantic tools hit read models, not OLTP joins.
- **Vacuum/analyze:** monitor dead tuples on hot tables (outbox, sessions); tune autovacuum per table if needed.

---

## 5. Application performance practices

| Area | Practice |
|---|---|
| Rendering | Server components by default; stream with `Suspense` per tile; client islands only for interaction |
| Data fetching | Query handlers return DTOs sized for the screen; no over-fetching full Prisma rows |
| Caching | Request memo + Redis for tenant/entitlements/grants/prices (`08` §10); read models for dashboards |
| Bundles | Per-route budgets (initial JS ≤ 170 KB gz for Station App routes; ≤ 250 KB for back office); `@next/bundle-analyzer` in CI; one icon set; dynamic import maps/charts |
| Images | `next/image` with S3 loader; thumbnails from the worker; WebP client compression before upload |
| Lists/tables | Virtualised tables for > 200 rows; server-side sort/filter |
| Forms | Server Actions with optimistic UI for low-risk updates; idempotency keys on retries |
| Charts | Recharts loaded lazily; pre-aggregated series from read models |
| Workers | Concurrency per queue tuned (notifications 20, ai 5, reports 2); rate limits for providers (Anthropic, WhatsApp, SMTP) |

---

## 6. Load & performance testing (k6)

| Scenario | Shape | Pass criteria |
|---|---|---|
| **Morning rush** | 1,500 stations opening days within 30 min + 6,000 users browsing | p95 < SLO; no DB pool exhaustion; error < 0.1% |
| **Day-close burst** | 1,500 stations submitting between 20:00–22:00 WAT with 40 tenders each + photos (presign) | p95 sync batch < 800 ms; outbox lag < 2 min |
| **Exec dashboards** | 500 concurrent execs hitting Command Center | p95 < 300 ms from read models |
| **Webhook storm** | 200 Paystack events/s for 2 min with 10% duplicates | zero double credits; all processed < 5 min |
| **Nightly jobs** | briefs for all tenants via Batch API + read-model rebuild | finished by 07:00 WAT |
| **Soak** | 8 h at 30% peak | no memory growth > 10%; stable latency |

Run in staging with a **synthetic data generator** (`scripts/seed-scale.ts`: N tenants × stations × 90 days) so Prisma plans match reality. Gate releases that touch hot paths on the k6 smoke profile (`16`).

---

## 7. Observability design

### 7.1 Telemetry pipeline
See `15` §14 (pino → Alloy → Loki; OTel → collector; GlitchTip/Sentry; Uptime Kuma/Gatus; alerts to the shared alerting service).

### 7.2 Standard fields on every log/span
`timestamp, level, service (web|worker), deploymentId, requestId/jobId, traceId, tenantId, actorType, actorId (hashed in logs), route|queue, method, status, durationMs, errorCode`

### 7.3 Metrics catalogue

| Category | Metric | Type |
|---|---|---|
| HTTP | `http_server_duration_ms{route,method,status}` | histogram |
| DB | `db_pool_in_use`, `db_pool_waiting`, `db_query_duration_ms{model,op}` (Prisma instrumentation) | gauge/histogram |
| Queue | `queue_depth{queue}`, `queue_oldest_job_age_s{queue}`, `job_duration_ms{queue,name}`, `job_failures_total{queue,name}` | gauge/histogram/counter |
| Outbox | `outbox_unpublished`, `outbox_publish_lag_s` | gauge |
| Projectors | `projector_lag_s{projector}` | gauge |
| Auth/security | `auth_login_failures_total{surface}`, `auth_lockouts_total`, `authz_denied_total{permission}`, `tenant_mismatch_total` (must be 0) | counter |
| Business | `station_days_submitted_total`, `station_days_late_total`, `exceptions_open{type,severity}`, `unreconciled_litres`, `unreconciled_naira`, `tenders_auto_matched_ratio` | counter/gauge |
| AI | `ai_requests_total{feature,model,outcome}`, `ai_tokens_total{feature,direction}`, `ai_cost_naira_total{tenant,feature}`, `ai_latency_ms{feature}`, `ai_proposal_acceptance_ratio{feature}` | counter/histogram/gauge |
| Notifications | `notifications_sent_total{channel,outcome}`, `push_tokens_pruned_total` | counter |
| Cost | `storage_bytes{tenant}`, `ai_cost_naira_total{tenant}` | gauge |

### 7.4 Dashboards (Grafana)
1. **Golden signals** (web, worker): traffic, errors, latency, saturation (pool, CPU, memory).
2. **Queues & outbox**: depth, age, failures, DLQ.
3. **Tenancy & security**: authz denials, tenant mismatches, login anomalies, webhook signature failures.
4. **Business health**: days submitted on time, open exceptions by severity, unreconciled litres/naira, auto-match ratio. This is the **product's own north-star board**.
5. **AI**: requests, cost per tenant/feature, latency, acceptance rates, eval scores trend.
6. **Per-tenant drill-down** for support (via tenant label).

### 7.5 Alerts
Defined in `15` §14 (P1/P2/P3). Add business-level alerts routed to the **tenant** (via the notification pipeline, not ops): station day not submitted by 23:00, receipts disputed, large cash shortages.

### 7.6 Tracing priorities
`defineRoute` span → Prisma spans → outbox write; worker job spans linked by `correlationId`; external calls (Anthropic, Paystack, notification service, S3) as client spans with redacted attributes.

---

## 8. Frontend & mobile performance budgets

| Surface | Budget |
|---|---|
| Station App (PWA/Expo) | App shell cached; capture screens work offline; image upload in background with retry; < 5 MB storage for reference data per station |
| Back office tables | First rows < 1 s; virtualised; server-side filters |
| Command Center | Tiles stream independently; skeletons; no layout shift (CLS < 0.1) |
| Client portal | < 1.5 s on 4G for dashboard; statements generated async |
| Marketing | Static; LCP < 1.5 s; Lighthouse ≥ 95 performance/SEO/a11y |

Lighthouse CI on key routes (`16`); RUM via `web-vitals` → OTel with route and tenant (hashed) labels.

---

## 9. Cost observability
- AI cost per tenant/feature/day with **soft and hard caps** per plan (`12`), alerting at 80%.
- Storage per tenant; notification volume per channel (SMS/WhatsApp are paid per message).
- A monthly platform report (AP-1) of infra + AI + messaging cost per tenant vs revenue, to protect margins.
