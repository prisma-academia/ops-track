# 21 — Hosting on the shared Dokploy VPS & How OpsTrack Fits

> **Status:** Draft v1 · **Captured:** 2026-12-22 with read-only Dokploy CLI calls.
> **Supersedes** the generic assumptions in `15` wherever they conflict. `15` stays the reference for *how* to deploy; this file says *where* and *with what*.
> **Redacted for the repository.** Server addresses, versions, the list of other projects on the VPS and internal admin hostnames are in the local, git-ignored `todov1/private/21-vps-inventory-full.md` (ask the operator for a copy). Connection strings and credentials come from Dokploy's UI, never from this repo.

---

## 1. Server facts (summary)

| Item | Value |
|---|---|
| Platform | Dokploy (Docker Swarm + Traefik) with HTTPS via Let's Encrypt |
| Health | Postgres and Traefik healthy at capture time |
| Wildcard certificates | A Dokploy DNS provider is configured, enabling **DNS-01** wildcard certificates **[verify it covers the OpsTrack zone]** |
| Housekeeping | Docker cleanup enabled; daily log cleanup |
| Addresses | Public IP, overlay/VPN addresses and server names: see the private inventory |

## 2. Patterns already used on this VPS (worth copying)

| Pattern | What it means for OpsTrack |
|---|---|
| One **shared** project for common services | Reuse it (§3) instead of running our own Postgres/Redis/MinIO |
| A private **container registry** (repo variable `REGISTRY`) | CI pushes `opstrack/web` and `opstrack/worker` images there and Dokploy deploys by tag |
| **Build once, deploy by image** (builder apps with replicas 0) | Build in GitHub Actions or on the build node, never on the serving node |
| Separate one-shot **`migrate`** and **`bootstrap`** apps per product | Run before web/worker roll on each release |
| A dedicated **`admin.`** sub-domain per product | Matches `22` (platform console at `admin.<domain>`) |
| A **nightly-reset demo tenant** | Copy for OpsTrack sales demos (optional) |

## 3. Shared services OpsTrack should reuse

| Service | Use in OpsTrack | Notes / decisions |
|---|---|---|
| **Postgres** (shared, with scheduled offsite + local backups) | Primary DB: create database `opstrack` + roles (`15` §6) | Add `opstrack` to the backup schedule; run one restore drill |
| **pgbouncer** | App connections in transaction mode; migrations go **direct** to Postgres | Use the direct URL for `migrate deploy` |
| **Redis** (shared) | Rate limiting, cache; queues later (D-32) | Verify `maxmemory-policy`; use the `opstrack:` prefix / own DB index (D-07) |
| **MinIO** (S3 API) | Object storage: private `opstrack-evidence` + public `opstrack-public` buckets | Replaces Cloudinary + ad-hoc S3; access key limited to those buckets |
| **Cloudflare R2** | Offsite DB backups (already configured) | — |
| **GlitchTip** | Error tracking (Sentry SDK compatible): web and worker | Create project `opstrack`, set `SENTRY_DSN` |
| **Uptime Kuma** | Monitors for `/api/health/live`, `/api/health/ready`, a canary tenant, worker heartbeat | Public status page for customers |
| **ntfy** | P1/P2 ops alerts to the on-call phone (topic `opstrack-alerts`) | The existing alert service |
| **Mail gateway** (SMTP relay) | Transactional email: OTPs, invoices, receipts, broadcasts | Needs SPF/DKIM/DMARC for the sending domain |
| **Evolution API** | WhatsApp (brief, receipts, reminders) for the pilot | Unofficial API: ban risk; official Cloud API before scale (D-08) |
| **Gotenberg** | Server-side PDF rendering (invoices, waybills, statements) | Replaces client-side print |
| **Meilisearch** | Optional ⌘K entity search per tenant | Postgres trigram first |
| **Umami** | Cookie-less product analytics | NDPA-friendly |
| **Message brokers** (RabbitMQ/NATS) | Not needed at first | Keep one queue technology for OpsTrack |
| **n8n** | Back-office automations owned by ops, never core flows | — |

## 4. Target layout for OpsTrack on this VPS

```mermaid
flowchart LR
  subgraph Internet
    U[Users / Mobile app]
    Y[Yusr webhooks]
  end
  subgraph Traefik["Traefik (Dokploy)"]
    R1["opstrack.ng · www"]
    R2["app.opstrack.ng"]
    R3["admin.opstrack.ng (platform console)"]
    R4["*.opstrack.ng (tenants, wildcard DNS-01)"]
    R5["api.opstrack.ng (v1 + webhooks)"]
  end
  subgraph Project_opstrack["Dokploy project: opstrack"]
    W[web ×2]
    WK[worker ×1]
    SC[scheduler: BullMQ repeatables inside worker]
    MG[migrate (replicas 0, run per release)]
    BS[bootstrap (replicas 0, seed plans/admin)]
  end
  subgraph Shared["Project: shared"]
    PG[(Postgres via pgbouncer)]
    RD[(Redis)]
    S3[(MinIO)]
    GT[GlitchTip]
    UK[Uptime Kuma]
    NT[ntfy]
    MAIL[mail-gateway]
    WA[Evolution API]
    GB[Gotenberg]
  end
  U --> Traefik --> W
  Y --> R5 --> W
  W --> PG & RD & S3 & GB
  WK --> PG & RD & S3 & MAIL & WA & GB
  W & WK --> GT
  UK --> W
  GT & UK --> NT
```

**Naming:** project `opstrack`, apps `web`, `worker`, `migrate`, `bootstrap`, same as the other product projects on the VPS. All images come from `$REGISTRY/opstrack/*`.

**Release order (the same as Yusr):** build → push → deploy `migrate` (one-shot, `prisma migrate deploy` against the **direct** Postgres URL) → deploy `bootstrap` (idempotent seeds: plans, platform admin, CoA templates) → roll `web` (start-first) → roll `worker`. The deploy-chain notification hook already exists for sequencing **[verify how deploy-chain is wired]**.

## 5. Differences from `15` (what changes)
1. **Registry:** the private VPS registry instead of GHCR. CI pushes there, or builds on the build node like the existing builder apps.
2. **Storage:** shared MinIO replaces Cloudinary. ADR-INF-03 is resolved (`20`).
3. **Alerts:** ntfy plus Uptime Kuma plus GlitchTip, all already running. No new observability stack is needed for Phase 0. Loki/Alloy stays optional.
4. **Email:** shared mail-gateway SMTP. The Resend/Google SMTP env vars become optional.
5. **WhatsApp:** Evolution API for the pilot, and the official Cloud API before scale (decision D-08).
6. **Payments:** **Yusr** (`api.yusr.ng`) replaces Paystack (`23`).
7. **Migrations/seeds:** the dedicated `migrate`/`bootstrap` apps replace the "CI `docker run` on dokploy-network" approach in `15` §10. Both work; the platform convention wins.
8. **PDFs:** Gotenberg replaces client-side print.

## 6. Pre-go-live checklist (VPS-specific)
- [ ] Pick the OpsTrack domain (decision D-01 in `24`). Point the apex, `www`, `app`, `admin`, `api` and the `*` wildcard A records at the VPS public IP (see the private inventory).
- [ ] Wildcard certificate via the Dokploy DNS provider (DNS-01). Confirm Traefik has the resolver; otherwise use a Cloudflare origin certificate (`15` §4).
- [ ] Create database `opstrack` with roles `opstrack_owner` / `opstrack_app` / `opstrack_ro` on shared Postgres. Add the pgbouncer pool entry.
- [ ] Redis: confirm `maxmemory-policy`; reserve a DB index or `opstrack:` prefix; create an ACL user if ACLs are on.
- [ ] MinIO: create the buckets `opstrack-evidence` (private) and `opstrack-public` (public-read), plus an access key limited to those buckets.
- [ ] GlitchTip project + DSN; Uptime Kuma monitors; ntfy topic; mail-gateway credentials + DKIM for the sending domain.
- [ ] Yusr: OpsTrack merchant account, settlement account (`sba_…`), live/test keys, webhook endpoint `https://api.<domain>/api/webhooks/yusr` (`23`).
- [ ] Platform invoice seller details (R2-5, CON-004): finance gives the legal name, address, TIN and billing e-mail; set `BILLING_SELLER_NAME`, `BILLING_SELLER_ADDRESS`, `BILLING_SELLER_TIN`, `BILLING_SELLER_EMAIL` in the deployment env (never the repo) before the first platform invoice, then check one invoice PDF.
- [ ] Backups: add the `opstrack` database to the shared Postgres backup schedule (R2 + local MinIO) and run one restore drill.
- [ ] Demo tenant project (nightly reset) — optional.
