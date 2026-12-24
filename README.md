# OpsTrack

Multi-tenant operations platform for fuel stations and haulage fleets: station
days, dips and sales, fleet orders and transports, client accounts, finance, and
self-serve billing. Next.js 16 (App Router) + Prisma 7 + PostgreSQL, with a
separate background worker.

The revamp plan, decisions and build log live in [`todov1/`](todov1/00-README.md).

## Surfaces and hosts

Each surface has its own host. `APP_DOMAIN` is the apex.

| Host | Surface |
|---|---|
| `<APP_DOMAIN>` / `www.` | Marketing site, demo request |
| `app.` | Sign-up, sign-in, workspace picker |
| `<tenant-slug>.` | Tenant admin app and client portal |
| `admin.` | Platform console (OpsTrack staff) |
| `api.` | Webhooks and the external API |

Session cookies are host-only. In production they use the `__Host-` prefix.

## Local development

Requirements: Node 24, PostgreSQL 16+ (17 recommended). Redis and an SMTP
catcher are optional: without Redis, rate limits are kept in memory per process.

```bash
# 1. Services (any Postgres works; these are just quick examples)
docker run -d --name opstrack-pg -e POSTGRES_USER=opstrack -e POSTGRES_PASSWORD=change-me \
  -e POSTGRES_DB=opstrack -p 5432:5432 postgres:17-alpine
docker run -d --name opstrack-mail -p 8025:8025 -p 1025:1025 axllent/mailpit   # optional

# 2. Configuration
cp .env.example .env     # required: SESSION_SECRET (16+ chars), OTP_PEPPER (8+),
                         # PLATFORM_ADMIN_PASSWORD (12+). Mailpit: SMTP_HOST=localhost SMTP_PORT=1025

# 3. Database
npm ci
npx prisma migrate deploy
npm run db:seed          # permissions, platform admin, billing catalogue

# 4. Run
npm run dev              # web on :3000
npm run worker:dev       # outbox relay + scheduled jobs (optional)
```

### Subdomains on localhost

With `APP_DOMAIN=localhost:3000` the surfaces are:

- http://localhost:3000: marketing
- http://app.localhost:3000: sign-up and sign-in
- http://admin.localhost:3000: platform console (seeded `PLATFORM_ADMIN_EMAIL`)
- http://acme.localhost:3000: the tenant with slug `acme`

Chrome, Edge and Firefox resolve every `*.localhost` name to 127.0.0.1 on
their own, so no hosts-file entries are needed. For other clients, send the
host header yourself, for example
`curl -H "Host: acme.localhost:3000" http://localhost:3000/api/health/live`, or
add the names to your hosts file. `next.config.ts` allows `*.localhost` as a
dev origin so hot reload works on every subdomain.

To test from a phone on your network, use a wildcard DNS name for your LAN IP
(for example `APP_DOMAIN=192-168-1-20.sslip.io:3000`) and restart the dev server.

### Demo data

`npm run seed:demo` writes two synthetic Nigerian demo workspaces into a
migrated database (run `npm run db:seed` first). Everything in them is made
up; e-mails end in `opstrack.test`.

- `demo-arewa-petroleum` (http://demo-arewa-petroleum.localhost:3000): four
  stations in Kano, Kaduna and Abuja with PMS, AGO and DPK tanks (strapping
  charts), pumps and nozzles, supervisors, cashiers and attendants, and 120
  days of dips, meter shifts, sales, tenders, POS and transfers, expenses,
  lodgements, waybill receipts from Dangote and NNPC depots with small transit
  losses, credit clients (haulage firms, schools, a hospital) with fills,
  monthly invoices and payments (some overdue), and variance, cash-shortage
  and equipment exceptions. Prices move over the window (PMS about ₦905 to
  ₦1,050 a litre), with weekly patterns and Nigerian public holidays.
- `demo-sahel-haulage` (http://demo-sahel-haulage.localhost:3000): a haulier
  on Lagos and Port Harcourt to Kano, Kaduna and Abuja lanes with own and
  subcontracted trucks, orders, trips with depot queues and demurrage, driver
  advances and road expenses, incidents (one insured accident), truck
  servicing and settlements.

Journals are posted through the normal posting services, so the trial balance
balances; day summaries, KPIs, order P&L and ageing are built by their own
jobs. Both workspaces are on a 30-day trial. Sign in with `owner@arewa.opstrack.test`
or `owner@sahel.opstrack.test` (the run prints every login) and the password in
`DEMO_PASSWORD`; outside production it defaults to `OpsTrack-Demo-2026!`.

Re-running deletes and recreates only those two workspaces. The script refuses
a database that holds other workspaces unless you pass `--allow-mixed`, and
in production it needs `--confirm <database-name>` and `DEMO_PASSWORD`.
`--purge` deletes the demo workspaces; `--days N` changes the history length.
Never run it against a shared database.

## Checks

```bash
npm run typecheck
npm run lint
npm run test:unit
npm run test:integration   # in-process Postgres (PGlite); no server needed
npm run db:check-drift     # migrations match schema.prisma
```

New migrations: change `prisma/schema.prisma`, generate SQL with
`prisma migrate diff` into a new folder under `prisma/migrations/`, then run
`npm run db:check-drift`. Do not run `prisma migrate reset` against shared
databases.

## Deployment

Docker image targets: `web`, `worker`, `migrate` (migrations only) and `bootstrap` (migrations, then seed).
Deployment notes are in [`todov1/15-dokploy-deployment.md`](todov1/15-dokploy-deployment.md).
