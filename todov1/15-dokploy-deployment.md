# 15 — Production Deployment on Dokploy (shared Postgres, Redis, notifications, alerts)

> **Status:** Draft v1 · **Owner:** Platform/DevOps · **Depends on:** `08` architecture (web + worker split), `10` security (SEC-010/011), `16` CI · **Feeds:** `18` Phase 0–1, `19` backlog (`OPS-*`)
>
> **Goal:** ship OpsTrack to an existing Dokploy environment that already runs **shared Postgres, Redis, notification and alerting services**. Requirements: zero-downtime deploys, wildcard tenant subdomains, safe migrations, background jobs, backups with restore drills, and observability that feeds the shared alerting stack.
>
> Research date: 2026-12-22. Items marked **[verify on server]** depend on the specific Dokploy and Traefik install and must be checked before go-live.

> **Update 2026-12-22:** the real Dokploy VPS has been inventoried in `21`. Where they differ, **`21` wins**: the private VPS registry instead of GHCR, shared MinIO/GlitchTip/Uptime Kuma/ntfy/mail-gateway, dedicated `migrate`/`bootstrap` apps (Yusr pattern), and **Yusr** instead of Paystack (`23`).

---

## 1. Why the current setup is not production-ready

| # | Current state (evidence) | Risk | Target |
|---|---|---|---|
| 1 | `Dockerfile`: single stage `node:20-alpine`, `npm ci` with devDeps, `COPY . .`, **runs as root**, `CMD npm start` | Large image, slow cold start, root process | Multi-stage, standalone output, non-root, `node server.js` |
| 2 | Dummy `ENV` secrets baked in: `SESSION_SECRET`, `OTP_PEPPER`, `PLATFORM_ADMIN_PASSWORD`, `APP_DOMAIN=localhost:3000`, `SMTP_*` | If Dokploy env is incomplete the app **boots with known secrets**; `APP_DOMAIN=localhost` makes every host resolve to *platform* → **unfiltered DB context** (SEC-010/011) | No secrets in the image; `SKIP_ENV_VALIDATION=1` only in the build stage; runtime fails fast |
| 3 | `.dockerignore` excludes only `.env` and `.env.*.local` | `.env.local` / `.env.production` and `.git` enter the image layers; Next standalone also **copies `.env*` into output** | `.dockerignore` excludes `.env*` (except `.env.example`), `.git`, `node_modules`, `.next`, `todov1`, `docs` |
| 4 | `db:migrate` and `db:migrate:deploy` both run `prisma db push`; migrations folder has drifted (6 migrations vs 65 schema commits) | Silent destructive diffs in prod, no history, no rollback | Baseline + `prisma migrate deploy` in a dedicated migrate step |
| 5 | `docker-compose.yml`: `container_name` (blocks replicas), Traefik **v2** `HostRegexp({subdomain:...})` syntax, HTTP-01 resolver (can't issue wildcards), `env_file .env` | Wildcard subdomains won't get certs, the router may not match on Traefik v3, can't scale | Dokploy Applications (Swarm) + Traefik v3 file-provider router + DNS-01 or uploaded wildcard cert |
| 6 | Cron routes ("Vercel Cron" comments), `node-cron` unused, `scripts/` deleted but referenced in `package.json` | Trials never expire, subscriptions never lapse, backups never run | BullMQ Job Schedulers in a **worker** service |
| 7 | Rate limiting uses Upstash **REST** and fails open | Dokploy's Redis speaks RESP, so limits are silently **off** | `ioredis` + `rate-limiter-flexible` |
| 8 | `/api/platform/backup` streams `pg_dump`, which isn't in the image → **200 with an empty file** | False sense of backup | Dokploy scheduled DB backups to S3 + restore drills; delete the endpoint |
| 9 | `/api/health` is DB-only and leaks error text | Probes can't tell liveness from readiness; info leak | `/api/health/live` + `/api/health/ready` (generic body) |
| 10 | Two pg pools per process, no pool size, broken dev singleton | Connection exhaustion on shared Postgres | One pool per process, `DB_POOL_MAX` budgeted (§6) |
| 11 | Logs: 44 `console.*` vs 8 pino calls; no request ID, no redaction | Unsearchable logs, PII in logs | pino JSON to stdout with redaction + requestId |
| 12 | Uploads go to Cloudinary and S3 with **public URLs**; MinIO CE is in maintenance mode (no new images since late 2025) | Evidence (receipts, IDs) publicly readable | One S3-compatible store (existing shared S3, or Garage/SeaweedFS/R2) with a **private** bucket and presigned URLs |

---

## 2. Target topology

```mermaid
flowchart LR
  subgraph Internet
    U[Browsers: platform, tenant admin, client portal]
    M[Expo mobile app]
    PS[Paystack webhooks]
  end
  subgraph Edge["Dokploy host(s) — Traefik v3"]
    T[Traefik<br/>apex + *.domain wildcard<br/>HSTS + rate-limit middleware]
  end
  subgraph Project["Dokploy project: opstrack (env: production / staging)"]
    W1[opstrack-web ×2..3<br/>Next.js standalone]
    WK[opstrack-worker ×1..2<br/>BullMQ workers + schedulers]
    MG[opstrack-migrate<br/>one-off job per release]
  end
  subgraph Shared["Shared services (already exist)"]
    PG[(Postgres<br/>db: opstrack)]
    RD[(Redis<br/>ACL user opstrack, prefix opstrack:*)]
    RQ[(Queue Redis — optional<br/>noeviction + AOF)]
    NT[Notification service<br/>email / SMS / WhatsApp / push]
    AL[Alerting<br/>ntfy / Apprise / Alertmanager]
    S3[(S3-compatible storage<br/>uploads + backups)]
    OB[Observability<br/>GlitchTip/Sentry · OTel · Loki · Uptime]
  end
  U --> T --> W1
  M --> T
  PS --> T
  W1 --> PG
  W1 --> RD
  W1 -- enqueue --> RQ
  WK --> RQ
  WK --> PG
  WK --> NT
  WK --> AL
  W1 --> S3
  WK --> S3
  MG --> PG
  W1 -. traces/errors/logs .-> OB
  WK -. traces/errors/logs .-> OB
```

| Service | Dokploy type | Image | Replicas | Domain | Notes |
|---|---|---|---|---|---|
| `opstrack-web` | Application (Docker image source) | `ghcr.io/<org>/opstrack:<sha>` target `web` | 2 (min) → 3 | apex, `app.` / platform host, `*.domain` via file-provider router | healthcheck, start-first, auto-rollback |
| `opstrack-worker` | Application | same tag, target `worker` | 1 (2 when queue volume grows) | none | BullMQ processors + Job Schedulers; tiny HTTP `/health` on internal port |
| `opstrack-migrate` | CI one-off `docker run` on `dokploy-network` (preferred), or Application in `ReplicatedJob` mode | target `migrate` | job | none | runs `prisma migrate deploy` with `MIGRATE_DATABASE_URL` |
| `opstrack-redis-queue` | Dokploy Redis (optional) | redis:7 | 1 | none | **only if the shared Redis uses an eviction policy**; BullMQ needs `noeviction` |

**Why Applications rather than a Compose stack:** Applications are Swarm services. They get replicas, healthchecks, start-first rolling updates with automatic rollback, and Traefik file-provider domains that update without redeploying. Stack-mode compose has no `build`, ignores `depends_on` ordering, and needs a redeploy for domain changes. A Stack-mode compose file is kept as an alternative (§13).

**Build in CI, never on the server.** Dokploy's own production guide warns that on-server builds can time out or freeze the host and take down every app on it.

---

## 3. Image: multi-stage Dockerfile (plan)

One Dockerfile with **four targets** (`web`, `worker`, `migrate`, plus shared stages), built once per commit and promoted unchanged (staging → production use the same digest).

```dockerfile
# syntax=docker/dockerfile:1
ARG NODE_VERSION=24-slim          # Prisma 7 needs Node ≥ 20.19; 24 LTS recommended
FROM node:${NODE_VERSION} AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl tini \
 && rm -rf /var/lib/apt/lists/*

FROM base AS deps
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

FROM base AS prod-deps             # prisma CLI must be a runtime dependency for the migrate target
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ARG GIT_SHA
ENV NODE_ENV=production NEXT_DEPLOYMENT_ID=${GIT_SHA} SKIP_ENV_VALIDATION=1
# prisma.config.ts must tolerate a missing URL at generate time
RUN DATABASE_URL="postgresql://build:build@localhost:5432/build" npx prisma generate
RUN npm run build && npm run build:worker \
 && rm -f .next/standalone/.env*        # standalone copies .env files into output

FROM base AS web
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 TZ=Africa/Lagos
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
USER node
EXPOSE 3000
ENTRYPOINT ["/usr/bin/tini","--"]
CMD ["node","server.js"]

FROM base AS worker
ENV NODE_ENV=production TZ=Africa/Lagos
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=builder  --chown=node:node /app/dist ./dist
COPY --from=builder  --chown=node:node /app/lib/generated ./lib/generated
USER node
ENTRYPOINT ["/usr/bin/tini","--"]
CMD ["node","dist/worker.mjs"]

FROM base AS migrate
ENV NODE_ENV=production
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json prisma.config.ts ./
COPY --chown=node:node prisma ./prisma
USER node
CMD ["npx","prisma","migrate","deploy"]
```

**Required code-side changes (tracked in `19`):**
- `next.config.ts`: `output: "standalone"`, `deploymentId: process.env.NEXT_DEPLOYMENT_ID`, security `headers()`, and `serverExternalPackages: ["argon2","ioredis","bullmq"]`. Keep `proxyClientMaxBodySize` aligned with the Traefik body limit.
- `lib/env.ts`: honour `SKIP_ENV_VALIDATION` (build only); split into `serverEnv` / `workerEnv`; make `CRON_SECRET` obsolete once the worker replaces cron routes. Remove `PLATFORM_ADMIN_PASSWORD` from runtime (seed-only). Drop unused `SESSION_SECRET`. Declare `NEXT_PUBLIC_S3_DOMAIN`, or remove it, since it is used in 3 places but undeclared.
- `prisma.config.ts`: `url: process.env.MIGRATE_DATABASE_URL ?? process.env.DATABASE_URL ?? ""`, and stop importing `dotenv/config` in production (Prisma 7 doesn't auto-load `.env`).
- `package.json`: remove the `db push` aliases; add `build:worker` (tsup/esbuild bundling `worker/index.ts`); delete the dead `db:backup` and `cron:backup` scripts.
- Pin Prisma to `7.x`. Prisma 8 is in RC; don't float `latest`.
- **Prisma 7 TLS:** invalid certs are rejected (`P1010`). On the internal Dokploy network use `sslmode=disable`, or mount the CA and set `NODE_EXTRA_CA_CERTS`.

**`.dockerignore` (target):** `.env*` · `!.env.example` · `.git` · `node_modules` · `.next` · `coverage` · `todov1` · `docs` · `*.md` (except README if needed) · `.claude` · `playwright-report` · `test-results`.

---

## 4. Domains, TLS & wildcard tenant subdomains

Hosts served:
- **Platform:** `example.com` (or `admin.example.com`, decide in ADR-INF-02).
- **Tenants:** `{slug}.example.com` (admin under `/admin`, client portal rewritten to `/c`).
- **Optional later:** tenant vanity domains (`fuel.acme.ng`).

Dokploy generates only `Host()` rules, so **wildcard routing needs a hand-written Traefik dynamic file**. Two options:

| Option | How | Pros | Cons |
|---|---|---|---|
| **A. DNS-01 via Traefik (recommended if DNS is on Cloudflare/Route53/etc.)** | Add a `letsencrypt-dns` resolver to Traefik static config (`/etc/dokploy/traefik/traefik.yml` **[verify on server]**), set the provider token (e.g., `CF_DNS_API_TOKEN`) in *Settings → Web Server → Traefik → Environment* (this recreates Traefik, a few seconds of outage, so schedule it), add a dynamic file router with `HostRegexp` | Real wildcard cert, automatic renewal | One-time manual Traefik setup |
| **B. Cloudflare proxy + Origin CA wildcard cert** | Upload the origin cert in Dokploy → Certificates; Cloudflare SSL "Full (strict)" | Simplest; DDoS/WAF for free | Must trust Cloudflare IP ranges for client IP; Universal SSL covers one level of subdomain only |

Dynamic router file (Traefik v3 syntax; **check the Traefik version Dokploy runs first**):

```yaml
# /etc/dokploy/traefik/dynamic/opstrack-tenants.yml   [verify path on server]
http:
  routers:
    opstrack-tenants:
      rule: HostRegexp(`^[a-z0-9-]+\.example\.com$`)
      entryPoints: [websecure]
      priority: 1                         # lower than Dokploy's exact Host() routers
      service: opstrack-web@docker        # or the file-provider service Dokploy created  [verify]
      middlewares: [opstrack-secure-headers, opstrack-ratelimit, opstrack-body-limit]
      tls:
        certResolver: letsencrypt-dns
        domains:
          - main: example.com
            sans: ["*.example.com"]
  middlewares:
    opstrack-secure-headers:
      headers:
        stsSeconds: 31536000
        stsIncludeSubdomains: true
        stsPreload: false                 # enable after 30 days of clean HSTS
        contentTypeNosniff: true
        referrerPolicy: strict-origin-when-cross-origin
    opstrack-ratelimit:
      rateLimit: { average: 50, burst: 100 }    # coarse edge limit; fine limits in-app
    opstrack-body-limit:
      buffering: { maxRequestBodyBytes: 20971520 }   # 20 MB, matches proxyClientMaxBodySize
```

**Rules:**
- Point DNS (`A example.com`, `A *.example.com`) at the server **before** adding domains. Test against the Let's Encrypt **staging** CA first.
- Unknown hosts must not reach the app as *platform* (SEC-011). The app returns 404 for unknown hosts, and the Traefik regex only accepts single-label subdomains.
- **Client IP:** Traefik sets `X-Forwarded-For`/`X-Real-IP`. The app trusts **only** the hop added by Traefik (configure `forwardedHeaders.trustedIPs` for Cloudflare if Option B). Never use the client-supplied left-most XFF (today's `lib/auth/audit.ts:43-48`).
- **Vanity domains (later):** one router per custom domain via the Dokploy domain API with HTTP-01. Traefik has no on-demand TLS, so automate creation from the platform console.
- **Streaming:** AI copilot responses stream via SSE. Traefik streams by default; set `X-Accel-Buffering: no` on SSE responses anyway.

---

## 5. Environment contract

Set shared values at **project/environment level** in Dokploy (`${{project.X}}` / `${{environment.X}}`) and service-specific ones per service. Turn **off** "create env file" for the build context (Dokploy can write `.env` into the context, which standalone would then copy into the image). Prefer a secrets provider (Vault/OpenBao, Infisical, Doppler, ...) if the environment already has one.

| Variable | Web | Worker | Migrate | Source | Notes |
|---|:-:|:-:|:-:|---|---|
| `DATABASE_URL` | ✓ | ✓ | | shared PG (role `opstrack_app`) | internal host on `dokploy-network`; `sslmode` per §3 |
| `MIGRATE_DATABASE_URL` | | | ✓ | shared PG (role `opstrack_owner`) | only the migrate job holds DDL rights |
| `DB_POOL_MAX` | ✓ (8) | ✓ (5) | | | see §6 budget |
| `REDIS_URL` | ✓ | ✓ | | shared Redis ACL user | replaces `UPSTASH_REDIS_REST_URL/TOKEN` |
| `QUEUE_REDIS_URL` | ✓ | ✓ | | queue Redis (or same as above if `noeviction`) | |
| `REDIS_PREFIX` | ✓ | ✓ | | `opstrack` | keys `opstrack:{rl,cache,next,bull}` |
| `APP_DOMAIN` / `APP_URL` | ✓ | ✓ | | `example.com` / `https://example.com` | all links built from `APP_URL` (https), not `http://` |
| `PLATFORM_HOST` | ✓ | | | `example.com` or `admin.example.com` | explicit; never default to platform |
| `OTP_PEPPER` | ✓ | | | secret | rotate per §11 |
| `SMTP_*` or `NOTIFY_*` | | ✓ | | shared notification service | the web tier enqueues; only the worker sends |
| `NOTIFY_API_URL`, `NOTIFY_API_KEY` | | ✓ | | shared notification service | if the shared service exposes an API (email/SMS/WhatsApp/push) |
| `EXPO_ACCESS_TOKEN` | | ✓ | | Expo | push + receipts |
| `ALERT_WEBHOOK_URL` (or `NTFY_URL`/`NTFY_TOPIC`/`NTFY_TOKEN`, `APPRISE_URL`) | ✓ | ✓ | | shared alerting | ops alerts only, sent via a queued `alert` job |
| `PAYSTACK_SECRET_KEY` | ✓ | ✓ | | secret | until per-tenant subaccounts (ADR-PAY-01) |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_EVIDENCE_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE` | ✓ | ✓ | | shared S3 | `S3_PUBLIC_BASE_URL` only for the public **branding** bucket |
| `ANTHROPIC_API_KEY` | ✓ | ✓ | | secret | AI gateway (`12`); separate keys per environment |
| `SENTRY_DSN` | ✓ | ✓ | | GlitchTip/Sentry | |
| `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_SERVICE_NAME` | ✓ | ✓ | | shared OTel collector | |
| `LOG_LEVEL` | ✓ | ✓ | ✓ | `info` | |
| `TZ` | ✓ | ✓ | | `Africa/Lagos` | business dates still computed explicitly with the tenant timezone |
| `DEFAULT_LOCALE`, `SUPPORTED_LOCALES` | ✓ | ✓ | | | |
| `NEXT_DEPLOYMENT_ID` | build arg | | | git SHA | skew protection |
| **Remove:** `SESSION_SECRET` (unused), `PLATFORM_ADMIN_PASSWORD` (seed only, one-off), `CRON_SECRET` (after worker), `UPSTASH_*`, `CLOUDINARY_*` (after storage consolidation), `RESEND_API_KEY` (if the shared notification service replaces it), `GOOGLE_*` (Drive backup path; Dokploy backups replace it) | | | | | |

---

## 6. Shared Postgres: database, roles, pool budget

1. **Database and roles** (one-time, run by the DB admin):
   - DB `opstrack`.
   - `opstrack_owner`: owns the schema; **migrations only**.
   - `opstrack_app`: DML only, **no `BYPASSRLS`**; runtime for web and worker.
   - `opstrack_platform`: `BYPASSRLS`; used only by the worker for cross-tenant platform jobs, once RLS lands (`10` §2.3).
   - `opstrack_ro`: read-only, for reporting/AI read paths/BI.
   - Also: `REVOKE CONNECT ... FROM PUBLIC`, and `ALTER DEFAULT PRIVILEGES FOR ROLE opstrack_owner GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO opstrack_app` (plus sequences).
2. **Connection budget.** Prisma 7 + `PrismaPg` pool: set `max`, `connectionTimeoutMillis: 5000`, `idleTimeoutMillis: 300000` (the defaults have **no connect timeout**). The `connection_limit` URL param no longer applies.

   | Component | Replicas | Pool max | Total |
   |---|---|---|---|
   | web | 3 | 8 | 24 |
   | worker | 2 | 5 | 10 |
   | migrate | 1 | 2 | 2 |
   | headroom (psql, backups, BI) | | | 10 |
   | **Ask of the shared PG** | | | **≈ 46** |

   Add **PgBouncer (transaction mode)** only if replicas grow. It can't carry session state, so with RLS use `SET LOCAL` inside transactions only, and migrations bypass the bouncer.
3. **Merge the two pools** (`lib/db/client.ts` + `raw-client.ts`) into one adapter per process with two clients. Fix the dev singleton (`globalForPrisma` assigned but never read).
4. **Extensions** (if allowed on the shared instance): `pg_stat_statements` (perf), `pg_trgm` (activity/search), `btree_gist` (exclusion constraints for "one open session per tank"/time ranges). Coordinate with the DB owner.
5. **Isolation on a shared server:** keep OpsTrack in its own database (not just its own schema) so `pg_dump`, restores, and role grants don't touch other apps. Don't enable "External Credentials" (public port) on the DB.

---

## 7. Migrations: from `db push` to `migrate deploy`

**One-time baseline** (Phase 0, `OPS-003`). Production was built with `db push`, so the migration history doesn't describe it.
1. Snapshot prod: Dokploy manual backup + `pg_dump --schema-only`.
2. In a scratch DB restored from that snapshot, generate a **catch-up migration**: `prisma migrate diff --from-migrations prisma/migrations --to-schema-datasource prisma/schema.prisma --script` (or diff from the live DB to the schema, to see real drift). Review it by hand.
3. Decide: either (a) squash into a new `0000_baseline` from the live schema (`migrate diff --from-empty --to-schema-datamodel`) and mark it applied (`prisma migrate resolve --applied 0000_baseline`) on every existing environment, or (b) keep history and add `000X_catch_up`, marked applied in prod. **(a) is simpler** given the drift.
4. CI gate from then on: `prisma migrate diff --exit-code` between `migrations/` and `schema.prisma` fails the build if someone edits the schema without a migration (`QA-012`).
5. `squawk` / pgfence lint on generated SQL for lock-heavy operations (`16`).

**Per release:**
- **Expand → migrate data → contract.** During a start-first rolling update, old and new code run simultaneously against the same schema. Every migration must be backward compatible with the previous release: add nullable columns/tables first, backfill in the worker, flip reads, then drop in a later release.
- Run `migrate deploy` **before** rolling web/worker. It takes a Postgres advisory lock (10 s timeout), so concurrent runners fail fast rather than corrupt.
- Long backfills run as **worker jobs** (batched, idempotent, resumable), never inside a migration.
- `CREATE INDEX CONCURRENTLY` for large tables (separate migration, no transaction).

**Where migrate runs** (Dokploy has no native pre-deploy hook):

| Option | How | Verdict |
|---|---|---|
| (a) CI-gated job | GitHub Actions → SSH (or a self-hosted runner on the host) → `docker run --rm --network dokploy-network --env-file <(secrets) ghcr.io/<org>/opstrack:<sha>-migrate` → exit 0 → call Dokploy deploy API | **Recommended** |
| (b) Dokploy Application in `ReplicatedJob` mode | Deploy `opstrack-migrate` first via API, wait, then deploy web | OK if SSH from CI is not allowed **[verify completion polling]** |
| (c) Entrypoint `migrate deploy && node server.js` | Every web replica attempts it | Avoid: couples boot to DDL, slows rollouts |

---

## 8. Redis usage (shared instance) & the worker

**Shared Redis**, via an ACL user `opstrack` limited to `~opstrack:*`:
- `opstrack:rl:*`: rate limiting (`rate-limiter-flexible` `RateLimiterRedis` with a `RateLimiterMemory` insurance limiter). **Fail closed** for login/OTP/reset.
- `opstrack:cache:*`: tenant lookup by slug (fixes 3–4 duplicate tenant queries per render), entitlements, permission sets, price table, with short TTLs and event-driven invalidation.
- `opstrack:next:*`: optional Next.js `cacheHandlers` (`'use cache'`) shared across replicas. **Defer**: the app is mostly dynamic and per-tenant. If adopted, every key includes `tenantId`.
- `opstrack:lock:*`: Redlock-style locks for singleton tasks if needed (BullMQ schedulers already dedupe).
- `opstrack:sse:*`: pub/sub for live dashboards (Command Center tiles, approvals inbox badges).

**Queue Redis.** BullMQ requires `maxmemory-policy noeviction` (instance-wide) and benefits from AOF. **Ask the shared-service owner which policy the shared Redis uses.** If it's an LRU cache, provision `opstrack-redis-queue` (Dokploy Redis, Run Command `redis-server --requirepass "$REDIS_PASSWORD" --appendonly yes --maxmemory-policy noeviction`) with a volume backup, since Dokploy has no Redis DB backups.

**Worker responsibilities** (`worker/index.ts`, same codebase, bundled):

| Queue | Producer | Jobs |
|---|---|---|
| `notifications` | domain events (outbox relay) | fan-out per recipient/channel → shared notification service / SMTP / Expo; Expo **receipts** check + token pruning; retries with backoff; dead-letter |
| `webhooks-in` | `/api/webhooks/paystack` (verify HMAC → enqueue → 200) | idempotent processing with a `WebhookEvent` unique key; `verifyTransaction` cross-check |
| `outbox` | DB `OutboxEvent` table | relay committed events to queues (transactional outbox, `08`) |
| `schedulers` (BullMQ `upsertJobScheduler`, `tz: Africa/Lagos`) | worker boot | trial warnings / expiry, subscription expiry → tenant state machine; document expiry; billing-cycle invoices; dunning; SLA escalations; nightly reconciliation; nightly AI briefs (Batch API); read-model refresh; retention purges; backup-verification ping |
| `reports` | user requests | PDF/Excel exports (statements, P&L, compliance packs) to S3 + signed link |
| `ai` | copilot/OCR | receipt OCR, anomaly scoring, brief generation (`12`) |
| `alerts` | anywhere | send to `ALERT_WEBHOOK_URL`/ntfy with dedupe and rate limits |

Worker rules: `maxRetriesPerRequest: null` on worker connections; `enableOfflineQueue: false` on producers in web; BullMQ `prefix: 'opstrack:bull'`, **never** the ioredis `keyPrefix`; `removeOnComplete`/`removeOnFail` with age caps; **no secrets/PII in job data** (stored in plaintext); `worker.close()` on SIGTERM with drain < 10 s (Swarm's default stop grace is likely 10 s **[verify]**). Health: an internal HTTP `/health` that reports Redis + DB + a heartbeat timestamp.

**Delete after the worker lands:** `app/api/platform/cron/*` routes, the `CRON_SECRET` env var, the `node-cron` dependency, the in-request synchronous notification sending, and `/api/platform/backup`.

---

## 9. Health, zero-downtime & rollback

**Endpoints:**
- `GET /api/health/live` → `200 {status:"ok"}` (process up; no dependencies). Used by the Docker healthcheck.
- `GET /api/health/ready` → checks DB `SELECT 1`, Redis `PING` and migration version ≥ expected. Returns `503` with a **generic** body when not ready. Used by uptime monitors and the CI post-deploy check. Includes `deploymentId` so CI can confirm the rollout finished.
- Platform-gated `/api/platform/health` keeps its detailed view (DB/S3/SMTP/Redis/queue depth).

**Dokploy Swarm settings for `opstrack-web`** (durations in **nanoseconds**, resources in bytes/nanoCPUs):

```json
// Health Check
{"Test":["CMD","node","-e","fetch('http://127.0.0.1:3000/api/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"],
 "Interval":10000000000,"Timeout":5000000000,"StartPeriod":30000000000,"Retries":3}
// Update Config
{"Parallelism":1,"Delay":10000000000,"FailureAction":"rollback","Monitor":30000000000,"Order":"start-first"}
// Rollback Config
{"Parallelism":1,"Order":"stop-first"}
// Resources: limits 1 vCPU / 1 GiB, reservations 0.25 vCPU / 384 MiB
{"Limits":{"NanoCPUs":1000000000,"MemoryBytes":1073741824},"Reservations":{"NanoCPUs":250000000,"MemoryBytes":402653184}}
```

**Applied on staging (OPS-006, 2026-12-22).**
- Health checks come from the image's `HEALTHCHECK` (web: `/api/health/live`; worker: `:WORKER_HEALTH_PORT/health`), so Dokploy's Health Check field stays empty and the Dockerfile is the single source.
- Web: Update Config as above (start-first, rollback on failure), Rollback Config stop-first, stop grace period 30 s, limits 1 vCPU / 1 GiB, reservations 0.25 vCPU / **256 MiB** (smaller than above because the VPS is shared).
- Worker: Update Config `{"Parallelism":1,"FailureAction":"rollback","Monitor":30000000000,"Order":"stop-first"}`. Stop-first because only one relay should run during a deploy; job slots are DB-claimed, so overlap would be safe anyway. Stop grace 30 s, limits 0.5 vCPU / 512 MiB, reservations 0.1 vCPU / 128 MiB.
- Bootstrap: restart policy on-failure (3 attempts).
- Production uses the same settings with web replicas = 2 once approved.

- No `curl` in slim images, so the healthcheck uses Node's `fetch`.
- `NEXT_DEPLOYMENT_ID` = git SHA gives **version-skew protection**: clients on an old build hard-reload instead of calling missing server actions/chunks.
- **Server Actions key:** one CI image runs on all replicas, so the per-build key is consistent. If the image is ever built twice for the same release, set `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` explicitly.
- **Graceful shutdown:** Next finishes in-flight requests on SIGTERM; `after()` callbacks are lost on redeploy, so anything that must complete goes to BullMQ.
- **Rollback:** automatic (Swarm, on a failed healthcheck) or manual (Dokploy → Deployments → previous image tag). Because migrations are expand-only per release, rolling back code never requires a DB rollback.
- **HA:** ≥2 web replicas; with ≥2 nodes, use a registry (GHCR) and **no volumes** (uploads in S3, never local disk). Traefik runs on the manager, so a manager failure still takes ingress down. Accept that, or put Cloudflare in front.

---

## 10. CI/CD pipeline (GitHub Actions → GHCR → Dokploy)

```mermaid
sequenceDiagram
  participant Dev as PR merged to main
  participant GA as GitHub Actions
  participant GHCR as GHCR
  participant DB as Shared Postgres (staging→prod)
  participant DK as Dokploy API
  participant App as opstrack-web/worker
  Dev->>GA: push main (tag vX.Y.Z for prod)
  GA->>GA: lint, typecheck, unit, integration (Testcontainers), e2e smoke, Trivy, OSV, migrate diff gate
  GA->>GHCR: build once → push :sha (web, worker, migrate targets), SBOM + provenance
  GA->>DB: run migrate image on dokploy-network (staging)
  GA->>DK: application.saveDockerProvider(:sha) + application.deploy (worker → web) [staging]
  GA->>App: poll /api/health/ready until deploymentId == sha; Playwright smoke J1/J3/J5/J9/J14/J20
  Note over GA: manual approval (GitHub Environment "production")
  GA->>DB: run migrate image (production)
  GA->>DK: deploy same :sha to production (worker → web)
  GA->>App: poll ready + smoke; on failure → Dokploy rollback + alert
```

- **Dokploy API:** `POST /api/application.saveDockerProvider` (image + GHCR creds) and `POST /api/application.deploy` with header `x-api-key`. Use **one API token per integration, with an expiry**, stored as a GitHub Environment secret. The Dokploy CLI/SDK/MCP server are alternatives; the MCP server is useful for agent-driven ops (`17`).
- **GHCR auth in Dokploy:** registry entry with a PAT (`read:packages` for pulls). The CI token needs `write:packages`.
- **Preview deployments** (Dokploy, GitHub-only): enable later for the staging project only, with environment-level overrides so previews never point at production DB/Redis/S3. Not for public repos.
- Full workflow definitions: `16` §CI.

---

## 11. Secrets management & rotation

| Secret | Rotation | Procedure |
|---|---|---|
| DB passwords (`opstrack_app`, `_owner`) | 6 months or on staff change | create new password → update Dokploy env → rolling redeploy → revoke old |
| Redis ACL password | 6 months | same |
| `OTP_PEPPER` | yearly | dual-pepper verify window (accept old+new for OTP TTL), then drop old |
| Paystack secret | on incident | Paystack dashboard roll → env → redeploy; webhook secret updated in lockstep |
| `ANTHROPIC_API_KEY` | 90 days | per-environment keys; workspace spend limits |
| Dokploy API tokens | expiry ≤ 90 days | one per integration |
| GHCR PATs | expiry ≤ 90 days | fine-grained where possible |
| Session tokens | n/a | hashed at rest after SEC-021; "log out everywhere" on incident |

The Dokploy panel itself: 2FA/passkeys for all members, least-privilege member roles, **port 3000 never public** (VPN/SSH tunnel), and the Dokploy self-backup encryption key stored outside Dokploy.

---

## 12. Backups & disaster recovery

| Asset | Mechanism | Schedule | Retention | RPO / RTO target |
|---|---|---|---|---|
| Postgres `opstrack` | **Dokploy DB backup** → S3 (`opstrack-backups`, SSE on, bucket-scoped key, prefix per env) | daily 02:00 WAT + pre-release manual | keep latest 14 daily; monthly copy kept 12 months (bucket lifecycle) | RPO 24h (→ 15 min with WAL archiving / PITR once the shared PG supports it); RTO 2h |
| Queue Redis (if dedicated) | AOF + Dokploy **volume** backup (turn-off-container option for consistency) | daily | 7 | jobs are re-creatable from the outbox; RPO 24h acceptable |
| Object storage | bucket versioning + lifecycle; cross-region replication if available | continuous | 90 days versions | |
| Dokploy config | Dokploy self-backup (`dokploy-postgres` + `/etc/dokploy`) | daily | 14 | |
| Traefik dynamic files | in git (`deploy/traefik/`) and applied by a script | on change | git | |

**Restore drills:** quarterly. Restore the latest prod backup into a scratch DB → run `migrate status` + a smoke-test suite + row-count checks → record the time taken (actual RTO) in the runbook. The worker runs a nightly **backup-freshness check** (latest object age < 26h) and alerts otherwise. Wire Dokploy's own "Database Backup" notification (success/failure) to the shared alerting channel.

**Tenant-level restore:** with every table tenant-keyed, write a tooling script to extract one tenant from a backup into a scratch DB and copy selected rows back. This is needed for "we deleted a station by mistake" cases without restoring everyone.

---

## 13. Alternative: single Stack-mode compose (if preferred)

```yaml
services:
  web:
    image: ghcr.io/<org>/opstrack:${IMAGE_TAG}-web
    env_file: .env                     # Dokploy writes UI vars here; not auto-injected
    networks: [dokploy-network]
    stop_grace_period: 30s
    healthcheck:
      test: ["CMD","node","-e","fetch('http://127.0.0.1:3000/api/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
      interval: 10s
      timeout: 5s
      retries: 3
      start_period: 30s
    deploy:
      replicas: 2
      update_config: { parallelism: 1, delay: 10s, order: start-first, failure_action: rollback, monitor: 30s }
      rollback_config: { parallelism: 1, order: stop-first }
      resources: { limits: { cpus: "1", memory: 1G } }
      labels:
        - traefik.enable=true
        - traefik.docker.network=dokploy-network
        - traefik.http.routers.opstrack-tenants.rule=HostRegexp(`^[a-z0-9-]+\.example\.com$`)
        - traefik.http.routers.opstrack-tenants.entrypoints=websecure
        - traefik.http.routers.opstrack-tenants.priority=1
        - traefik.http.routers.opstrack-tenants.tls.certresolver=letsencrypt-dns
        - traefik.http.routers.opstrack-tenants.tls.domains[0].main=example.com
        - traefik.http.routers.opstrack-tenants.tls.domains[0].sans=*.example.com
        - traefik.http.routers.opstrack-apex.rule=Host(`example.com`)
        - traefik.http.routers.opstrack-apex.entrypoints=websecure
        - traefik.http.routers.opstrack-apex.tls.certresolver=letsencrypt-dns
        - traefik.http.services.opstrack-web.loadbalancer.server.port=3000
  worker:
    image: ghcr.io/<org>/opstrack:${IMAGE_TAG}-worker
    env_file: .env
    networks: [dokploy-network]
    stop_grace_period: 30s
    deploy: { replicas: 1, update_config: { order: start-first, failure_action: rollback } }
networks:
  dokploy-network: { external: true }
```

Stack mode: labels under `deploy.labels`, no `build`, no `container_name`, and **no `depends_on` ordering**, so migrations still run from CI first. Compose domain edits need a redeploy. Avoid "Isolated Deployments" for this stack: it can cut the stack off from the shared DB on `dokploy-network`.

---

## 14. Observability & alerting (feeding the shared services)

| Signal | Tooling | Detail |
|---|---|---|
| **Logs** | pino JSON → stdout → Docker `json-file` (rotate `max-size 10m`, `max-file 3`) → **Grafana Alloy** → Loki (Promtail is EOL since 2026-03-02) | fields: `requestId`, `tenantId`, `actorId`, `route`, `status`, `durationMs`, `deploymentId`; redaction list in `10` §2.4; replace the 44 `console.*` calls |
| **Errors** | `@sentry/nextjs` → GlitchTip (lightweight, Sentry-SDK compatible **[verify SDK compat]**) or the shared Sentry | `instrumentation.ts` `onRequestError` covers render/route/action/proxy; worker uses `@sentry/node`; release = git SHA |
| **Traces** | OpenTelemetry (`@vercel/otel` `registerOTel` or `NodeSDK`) → shared OTel collector → Tempo/Jaeger/SigNoz | Prisma spans via `@prisma/instrumentation`; BullMQ job spans |
| **Metrics** | OTel metrics or `prom-client` `/metrics` (internal only) | HTTP latency histograms per route, DB pool usage, queue depth/age per queue, job failure rate, AI tokens/cost per tenant, business KPIs (days submitted, unreconciled litres) |
| **Uptime** | Uptime Kuma or Gatus (Dokploy templates) | `/api/health/ready`, one canary tenant subdomain, the client portal, cert expiry (alert at 14 days) |
| **Dokploy events** | Dokploy notifications → same channel | App deploy, build error, DB backup, server threshold, Docker cleanup |
| **Business alerts** | the app's own notification pipeline (to tenant users) | separate from ops alerts: exceptions, approvals, SLA breaches (`07`) |

**Alert routing (ops):**
- **P1** (page): ready check failing > 2 min · 5xx rate > 2% over 5 min · queue `notifications` oldest job > 10 min · backup missing > 26h · DB connections > 90% of budget · cert < 7 days.
- **P2** (chat): auth anomalies (failed-login spike, lockouts > N/h) · webhook signature failures · cross-tenant 404 spike · AI cost per tenant > daily cap · disk > 80%.
- **P3** (digest): slow queries (pg_stat_statements top 10) · dependency vulnerabilities · Renovate backlog.

Integration contract with the shared alerting service: **env vars only** (`ALERT_WEBHOOK_URL` or ntfy/Apprise vars), no vendor SDK lock-in, sent from the worker via the `alerts` queue with dedupe keys so an alert storm can't block requests.

---

## 15. Host hardening (if the team also administers the Dokploy host)

- Ubuntu/Debian LTS + unattended-upgrades; SSH keys only; Fail2Ban/CrowdSec.
- UFW allows 22/80/443 only, **plus `ufw-docker`** (Docker bypasses UFW).
- Never expose Dokploy :3000; Traefik dashboard off the public network.
- Docker `live-restore: true` and log rotation in `daemon.json`; Docker Cleanup enabled in Dokploy.
- Behind Cloudflare: restrict origin 80/443 to Cloudflare IP ranges; `forwardedHeaders.trustedIPs`.
- Paystack webhook: optionally allowlist Paystack's published source IPs at Traefik **[verify current list in Paystack docs]**; HMAC verification stays mandatory.

---

## 16. Go-live runbook (first production cut-over)

**T-14 days**
1. DB owner creates DB/roles (§6); Redis owner creates the ACL user and confirms the eviction policy (§8).
2. DNS: `A`/`AAAA` for apex + wildcard; Traefik DNS-01 resolver configured and tested on the staging CA.
3. GHCR + Dokploy registry entry; Dokploy projects `opstrack` (envs: staging, production).
4. Baseline migration produced and tested on a restored prod snapshot (§7).

**T-7 days**
5. Staging fully deployed via the pipeline. Run the e2e suite and the tenant-isolation suite (`16`), plus a k6 smoke test of the top 10 routes.
6. Backups configured; **first restore drill on staging** done and timed.
7. Alerts wired: uptime → shared channel; Dokploy notifications; GlitchTip; log shipping.

**T-0 (low-traffic window, e.g., Sunday 22:00 WAT; stations operate around the clock, so announce it)**
8. Freeze writes: maintenance banner, mobile sync paused via feature flag.
9. Manual backup + checksum.
10. `migrate resolve --applied 0000_baseline` (if squashing), then `migrate deploy`.
11. Deploy worker, then web. Wait for `/api/health/ready` = new `deploymentId`.
12. Smoke: platform login, tenant admin login, client portal, mobile sync replay, Paystack test webhook, email/push delivery.
13. Lift the freeze. Watch dashboards for 2 hours.

**Rollback plan:** redeploy the previous image tag (schema is expand-compatible). If the migration itself failed mid-way, restore from the T-0 backup (that's why writes were frozen).

**T+1 to T+7:** daily error-budget review; tune rate limits; confirm scheduled jobs ran (trial expiry, backups, briefs); then remove the legacy `docker-compose.yml`/Dockerfile paths and the obsolete env vars.

---

## 17. Open items to confirm with the shared-services owners
1. Shared Postgres: version, `max_connections` share, allowed extensions, PITR/WAL archiving availability, TLS on the internal network?
2. Shared Redis: version, **eviction policy**, ACL support, persistence, memory quota?
3. Notification service: API shape (HTTP? queue?), channels (email, SMS, WhatsApp BSP, push), delivery receipts/webhooks, per-tenant sender identities?
4. Alerting: ntfy/Apprise/Alertmanager/other? Severity routing, on-call tool?
5. Object storage: existing S3-compatible service and endpoint, private buckets + presign support, lifecycle/versioning?
6. Observability: existing Sentry/GlitchTip, OTel collector, Loki/Grafana?
7. Dokploy: version, Traefik version (v3 regex syntax), single-node or Swarm multi-node, registry, secrets provider in use?
8. Hosting region and NDPA data-residency stance (ADR-INF-01, `10` §3).

---

## Sources
- Dokploy: [Going to production](https://docs.dokploy.com/docs/core/applications/going-production) · [Advanced (Swarm settings)](https://docs.dokploy.com/docs/core/applications/advanced) · [Zero-downtime](https://docs.dokploy.com/docs/core/applications/zero-downtime) · [Rollbacks](https://docs.dokploy.com/docs/core/applications/rollbacks) · [High availability](https://docs.dokploy.com/docs/core/applications/high-availability) · [Domains](https://docs.dokploy.com/docs/core/domains) · [Certificates](https://docs.dokploy.com/docs/core/certificates) · [Variables](https://docs.dokploy.com/docs/core/variables) · [Secrets providers](https://docs.dokploy.com/docs/core/secrets-providers) · [DB backups](https://docs.dokploy.com/docs/core/databases/backups) · [Volume backups](https://docs.dokploy.com/docs/core/volume-backups) · [Schedules](https://docs.dokploy.com/docs/core/schedule-jobs) · [Production hardening](https://docs.dokploy.com/docs/core/guides/production-hardening) · [Auto-deploy/API](https://docs.dokploy.com/docs/core/auto-deploy) · [GHCR registry](https://docs.dokploy.com/docs/core/registry/ghcr) · [Wildcard discussion #2057](https://github.com/Dokploy/dokploy/discussions/2057)
- Next.js: [Self-hosting](https://nextjs.org/docs/app/guides/self-hosting) · [`output: standalone`](https://nextjs.org/docs/app/api-reference/config/next-config-js/output) · [`deploymentId`](https://nextjs.org/docs/app/api-reference/config/next-config-js/deploymentId) · [`cacheHandlers`](https://nextjs.org/docs/app/api-reference/config/next-config-js/cacheHandlers) · [Docker example](https://github.com/vercel/next.js/tree/canary/examples/with-docker) · [OpenTelemetry](https://nextjs.org/docs/app/guides/open-telemetry) · [CSP](https://nextjs.org/docs/app/guides/content-security-policy)
- Prisma 7: [Upgrade guide](https://www.prisma.io/docs/orm/more/upgrade-guides/upgrading-versions/upgrading-to-prisma-7) · [Connection pool](https://www.prisma.io/docs/orm/v7/prisma-client/setup-and-configuration/databases-connections/connection-pool) · [Deploy migrations](https://www.prisma.io/docs/orm/v7/prisma-client/deployment/deploy-database-changes-with-prisma-migrate) · [Config reference](https://www.prisma.io/docs/orm/reference/prisma-config-reference)
- BullMQ: [Job schedulers](https://docs.bullmq.io/guide/job-schedulers) · [Going to production](https://docs.bullmq.io/guide/going-to-production) · `rate-limiter-flexible`: [repo](https://github.com/animir/node-rate-limiter-flexible)
- Observability: [Promtail EOL → Alloy](https://grafana.com/docs/alloy/latest/set-up/migrate/from-promtail/) · [ntfy publish API](https://docs.ntfy.sh/publish/) · Storage: [MinIO alternatives (InfoQ)](https://www.infoq.com/news/2025/12/minio-s3-api-alternatives/) · Payments: [Paystack webhooks](https://paystack.com/docs/payments/webhooks/)
