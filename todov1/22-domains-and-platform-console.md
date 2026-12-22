# 22 — Dedicated Subdomains & the Platform Admin/Communication Console

> **Status:** Draft v1 · Extends `08` (architecture), `10` (security), `11` (IA) and `15`/`21` (deployment).
> **Goal:** every surface has its own host, cookie jar and security policy. OpsTrack staff run the whole business (tenants, billing, support, communications, operations) from one **robust console** on a dedicated subdomain.

---

## 1. Host map

`<domain>` is a placeholder until decision D-01 (`24`). The examples use `opstrack.ng`.

| Host | Surface | Who | Auth / cookie | Notes |
|---|---|---|---|---|
| `opstrack.ng`, `www.` | Marketing site, pricing, legal, blog | Public | none | Static/cached (PLAT-004); "Start free trial" → `app.` |
| `app.opstrack.ng` | **Account hub**: sign-up, sign-in, workspace picker, **self-serve onboarding & billing** (`23`), invitations, password reset | Prospects, tenant owners, all tenant users before they pick a workspace | `__Host-ot_app` (host-only) | One identity across workspaces; hands off to the tenant host with a one-time code |
| `{tenant}.opstrack.ng` | **Tenant workspace** (staff) at `/`, plus the **client portal** at `/portal` | Tenant staff, B2B clients | `__Host-ot_t` (host-only per tenant) | Keeps today's tenant subdomains; `/admin/*` becomes the root over time (UX-003) |
| `admin.opstrack.ng` | **Platform Console** (this file §2) | OpsTrack staff only | `__Host-ot_pc`, mandatory MFA, optional IP allowlist, short idle timeout | Never resolves tenant context; separate CSP; `noindex` |
| `api.opstrack.ng` | `/v1` REST for mobile/partners, **webhooks** (`/webhooks/yusr`), OpenAPI docs | Mobile app, partners, Yusr | Bearer tokens / HMAC | No cookies; CORS closed; rate limited per key |
| `status.opstrack.ng` | Public status page | Customers | — | Uptime Kuma status page (CNAME to the shared instance) |
| `docs.opstrack.ng` | Help centre / user manual (optional) | Users | — | Same pattern as the existing product docs sites |
| `demo.opstrack.ng` | Demo tenant, reset nightly | Sales | demo login | Copy the `demo` project pattern (`21`) |

**Reserved slugs** that can never be tenant subdomains: `www, app, admin, api, status, docs, demo, mail, mx, smtp, static, cdn, assets, auth, login, help, support, billing, pay, console, platform, dev, staging, test, ns1, ns2` plus anything matching `^(xn--|.*-internal$)`.

### Routing rules (proxy)
1. Resolve the host **exactly**, and fail closed: an unknown host returns 404, never platform (SEC-011).
2. `admin.` → only `/(console)` routes, and the API is limited to `/api/platform/*`. Tenant routes return 404 here.
3. `app.` → only `(account)` routes and `/api/account/*`, `/api/billing/*`.
4. `{tenant}.` → tenant + portal routes. `/api/platform/*` returns 404 here.
5. `api.` → `/api/v1/*` and `/api/webhooks/*` only.
6. Host names come from env (`APP_DOMAIN`, `PLATFORM_HOST`, `ACCOUNT_HOST`, `API_HOST`), so the naming decision stays reversible.
7. Development: `*.localhost` (`admin.localhost:3000`, `acme.localhost:3000`).

### Security per host
- **Host-only `__Host-` cookies.** No `Domain=.opstrack.ng` cookie, so a compromised tenant page cannot ride a console session.
- **Console:** MFA (TOTP/WebAuthn) mandatory, step-up for dangerous actions, optional office/VPN allowlist (a VPN mesh already runs on the VPS), session idle timeout of 15 minutes, absolute timeout of 8 hours.
- **Separate CSP** per surface. Console: no third-party scripts at all.
- **Cross-host hand-off:** `app.` mints a one-time code bound to the tenant host, valid 60 s and single use. The tenant host exchanges it for its own session.

---

## 2. Platform Console (`admin.<domain>`)

### 2.1 Staff roles (platform RBAC)

| Role | Can |
|---|---|
| **Owner** | Everything, including staff management and pricing |
| **Ops admin** | Tenant lifecycle, entitlements, feature flags, jobs, maintenance |
| **Billing** | Plans, invoices, credits, refunds requests, dunning, Yusr reconciliation |
| **Support** | Read tenant data (masked PII), tickets, **impersonate with reason** (audited, time-boxed, tenant notified) |
| **Comms** | Announcements, broadcasts, templates, changelog |
| **Read-only / Auditor** | Dashboards, audit log |

Four-eyes rules: refunds and credits above a threshold, tenant deletion, plan price changes and staff role changes all need a second approver.

### 2.2 Modules

| Module | Key capabilities |
|---|---|
| **Overview** | MRR/ARR, new trials, trial→paid conversion, churn, past-due amount, active tenants, DAU/WAU, error rate, queue depth, webhook failures; anomaly highlights (🤖 AX) |
| **Tenants** | Search and filter (status, plan, health, region); **tenant 360°**: profile, owner, plan and entitlements, usage vs limits (stations, trucks, users, storage, AI credits), billing history, health score, activity timeline, notes, support tickets, audit trail |
| **Tenant lifecycle actions** | Approve/verify (KYC if required), extend trial, change plan, grant credit/coupon, apply grace, suspend/unsuspend (reason required), set read-only, **export data**, schedule deletion (four-eyes), restore within the grace window; each action follows the L1 state machine (`06`, extended in `23`) |
| **Billing** | Plan & price catalogue (versioned), add-ons, coupons/discounts, invoices (search, PDF, resend, void with reason), payments (Yusr transactions linked to invoices), **unmatched/late/over/underpayments queue**, credit notes, refunds (requested here, executed in Yusr), dunning schedules, revenue reports, Yusr settlement statements reconciliation |
| **Communications** | **Announcements** (in-app banners/modals by segment, scheduled, expiry); **broadcasts** by email, WhatsApp, in-app or push to segments (plan, status, module, region, role) with preview, test send, schedule, throttling, quiet hours (Africa/Lagos) and delivery/open stats; **templates** (versioned, multi-language, variables, lint for missing vars); **maintenance notices** (auto banner + status page); **changelog / release notes** published to the in-app "What's new"; **transactional template** management (OTP, invoice, receipt, dunning) |
| **Support desk** | Inbox of tickets from the in-app "Help" widget, email (mail-gateway) and WhatsApp; assignment, SLA timers, macros, internal notes, link to tenant 360°; CSAT; "view as tenant" (impersonation with reason) |
| **Leads & sales** | Demo requests and leads (from the landing page), pipeline stages, conversion to tenant (pre-filled onboarding link), follow-up tasks |
| **Operations** | Jobs & queues (BullMQ: counts, failed jobs, retry/drain with audit), scheduled jobs and their last runs, webhooks in/out (Yusr events with replay), outbox lag, **feature flags** (global / per plan / per tenant), **kill switches** (AI, WhatsApp, signups, payments), maintenance mode (global or per tenant), system health (DB, Redis, S3, mail, WhatsApp, Yusr) |
| **Security & audit** | Platform audit log (immutable, filterable, exportable), staff sessions/devices, impersonation log, failed logins and lockouts, API keys per tenant, data-subject requests (NDPA export/delete) tracker |
| **AI ops** | Per-tenant AI usage and cost, credits, model/route settings, evals dashboard, prompt registry versions, kill switch (`12`) |
| **Settings** | Staff & roles, MFA policy, IP allowlist, branding of system emails, legal documents (versioned ToS/Privacy/DPA with acceptance tracking), regions/currency defaults, integrations (Yusr keys rotation status, SMTP, WhatsApp, GlitchTip DSN — **status only, never secret values**) |

### 2.3 Communication model (shared by console and tenant apps)

```mermaid
flowchart LR
  A[Console: compose message] --> T[Template + variables + locale]
  T --> S[Segment resolver: tenants × roles × channels]
  S --> P[Preference & quiet-hours filter]
  P --> Q[BullMQ comms queue, throttled]
  Q --> E[Email: mail-gateway]
  Q --> W[WhatsApp: Evolution API → Cloud API]
  Q --> I[In-app inbox + banner]
  Q --> PU[Push: Expo]
  E & W & I & PU --> R[Delivery receipts → message_deliveries]
  R --> M[Console stats: sent/delivered/read/failed]
```

**Tables:** `comms_template`(versioned), `comms_campaign`(segment, schedule, status), `comms_message`(per recipient, channel, status), `announcement`(audience, placement, starts/ends), `announcement_dismissal`, `changelog_entry`, `support_ticket`, `support_message`, `platform_note`, `platform_audit_log`, `feature_flag`, `feature_flag_override`.

### 2.4 Non-functional
- Every console mutation is audited with actor, reason, before/after and IP. There are no hard deletes.
- Tenant data viewed in the console is masked by default (phone, email, bank). Unmasking needs a reason and is logged.
- Bulk actions run as jobs with progress, dry-run preview and cancel.
- WCAG 2.2 AA and keyboard-first (command palette `⌘K` over tenants, invoices, tickets).

---

## 3. Backlog additions (summary; full rows in `19` §12)
- **DOM-001..006**: host map in env, proxy rewrite per host, reserved slugs, host-only cookies, cross-host hand-off, dev `*.localhost`.
- **CON-001..014**: console shell + staff RBAC + MFA, overview metrics, tenant 360°, lifecycle actions, billing ops, comms (announcements, broadcasts, templates, changelog), support desk, leads, operations (queues, flags, kill switches, maintenance), audit & security, AI ops, settings.
