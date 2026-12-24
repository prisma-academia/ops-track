# 10 — Security, Privacy & Compliance

> **Status:** Draft v1 · **Owner:** Eng lead + DPO · **Depends on:** `03` audit · **Feeds:** `18` Phase 0 (hotfixes), `19` backlog (`SEC-*`), `15` deployment
>
> **Severity legend:** 🔴 Critical (exploit now / money or cross-tenant impact) · 🟠 High · 🟡 Medium · ⚪ Low.
> Findings were produced by read-only audits on 2026-12-22. The ✅ items were **re-verified by hand** against the code.

---

## 0. P0 hotfix track: "stop the bleeding" (do before any revamp work)

These are small, surgical fixes. Each should ship as its own PR with a regression test, **before** the refactor in `08` starts. Estimated total: 4–6 engineering days.

| ID | 🔴 Issue | Evidence | Fix (minimal) |
|---|---|---|---|
| **SEC-001** ✅ | **Password-reset OTP brute force → account takeover (incl. platform super admin).** The rate-limit key embeds the guessed code (`${email}:${otp}`), so every guess gets a fresh bucket. `findActiveOtpReset` has no attempt counter; IP comes from a spoofable `X-Forwarded-For`; the limiter fails open without Upstash. | `app/api/auth/reset-password/route.ts:37-39`, `lib/auth/password-reset-otp.ts:53-66`, `lib/auth/audit.ts:43-48`, `lib/auth/rate-limit.ts` | Key the limiter on `email` (normalised) only; add `attempts` column + max 5 per reset row (then invalidate); constant response; disable OTP reset channel for platform users; trusted-proxy IP. |
| **SEC-002** ✅ | **Unauthenticated, cross-tenant mutating endpoint** `GET /api/tenant/fleet/deliveries/sync`: scans every tenant's deliveries and overwrites `litersReceived`; leaks `e.message`. | `app/api/tenant/fleet/deliveries/sync/route.ts` | Delete the route (logic is superseded by waybill dipping flow). |
| **SEC-003** ✅ | **Cross-tenant reads/writes in fleet.** `availability` lists every tenant's trucks/drivers; `transactions` POST updates another tenant's delivery by ID; invitation create/accept look up orders/invitations by ID without tenant. Root cause: the fleet models are missing from `STRICT_SCOPED`. | `fleet/availability/route.ts`, `fleet/transactions/route.ts:103-118`, `fleet/orders/[id]/invitations/**`, `lib/db/scoped-models.ts` | Add **all 21 missing tenant-owned models** to `STRICT_SCOPED` (Supplier, Depot, Transporter, Truck, Driver, Order, Transport, TransportLossLog, Delivery, Transaction, TransportTripLeg, DriverAssignment, TransportInvitation, VarianceLog, WaybillDipping, DippingSession, DipCorrection, StockMovement, TenantModule, TenantSubscription; add `tenantId` to `DippingClosing`), and delete or lock unused orphan routes (`transactions` POST, `deliveries/[id]/payments`, `deduct-shortage`, `availability`, invitations) until rebuilt. Add the schema-vs-list test (QA-004). |
| **SEC-004** ✅ | **Cron auth bypass**: when `CRON_SECRET` is unset, `Authorization: Bearer undefined` passes → anyone can mass-suspend tenants / spam emails. | `app/api/platform/cron/*/route.ts:11-12`, `lib/env.ts:12` | Make `CRON_SECRET` required in production; constant-time compare; switch to POST; then move jobs to the worker (`08`). |
| **SEC-005** ✅ | **Secret leakage**: `GET /api/platform/users` (and the invite response) return full rows incl. `passwordHash`; OTP codes are logged to stdout in every environment. | `app/api/platform/users/route.ts:31-36,99`, `lib/auth/otp.ts:32-34` | Explicit `select` DTOs; remove OTP logging outside `NODE_ENV=development`. |
| **SEC-006** | **Privilege escalation**: platform `users:write` holder can grant themselves every key (incl. `settings:write` = full DB dump) and reset a super-admin's password; tenant `users:write` holder can apply the Owner/Admin template to themselves. | `api/platform/users/[id]/permissions/route.ts:15-31`, `api/tenant/users/[id]/apply-role/route.ts:13-50`, `.../permissions/route.ts:30-80` | "Grant only what you hold"; no self-edit of permissions; super-admin targets require super-admin actor. |
| **SEC-007** ✅ | **Station segregation of duties broken**: the mobile `reports:write` grant (used to submit sales) also satisfies `TENANT_SHIFTS_WRITE`, which approves payments; built-in Cashier role approves; `TENANT_CLIENTS_WRITE` (credit dispense) is satisfied by **any** mobile permission; station expense PATCH approves with **no permission key**; sales-log POST has no permission key. | `lib/auth/permissions.ts:116-151`, `.../payments/[paymentId]/route.ts:26`, `stations/[id]/expenses/[expenseId]/route.ts:23`, `stations/[id]/sales-logs/route.ts:128` | Remove `ALL_MOBILE_PERMISSION_KEYS` equivalences for write keys; add explicit keys to unguarded routes; enforce `reviewerId ≠ recordedById` and `approverId ≠ recordedById`. |
| **SEC-008** | **Client-controlled prices**: sale `pricePerLiter`, session-open price (which also writes a `PriceControl`), and client dispense price come from the request body; dispense terminal falls back to a hard-coded ₦750. | `sales-logs/route.ts:234`, `dipping-sessions/route.ts:140-147`, `clients/dispense/route.ts:16,179`, `dispense-terminal.tsx:80` | Resolve price server-side from `PriceControl` effective at the event time; reject mismatches beyond a tolerance; remove the fallback. |
| **SEC-009** | **Money races & double credit**: Paystack webhook idempotency is `findFirst` on a non-unique `reference`; balances computed outside the transaction and written as absolute values (webhook, client dispense); "Settle Debt" for postpaid credits the wallet instead of reducing debt. | `webhooks/paystack/route.ts:40-84`, `schema.prisma:501`, `clients/dispense/route.ts:179-237`, `client-portal-dashboard.tsx:575-584` | Unique `(tenantId, reference, type)`; atomic `increment/decrement` inside the transaction; `PaymentEvent` store; separate `purpose: DEBT_SETTLEMENT`; verify amount+currency for invoices. |
| **SEC-010** | **Image secrets & leaky build context**: Dockerfile bakes dummy `SESSION_SECRET`, `OTP_PEPPER`, `PLATFORM_ADMIN_PASSWORD`, `APP_DOMAIN=localhost:3000` as `ENV` (if a Dokploy env var is missing the app boots with **known values**, and `APP_DOMAIN=localhost` makes every host resolve to *platform*, which means unfiltered context); `.dockerignore` lets `.env.local`/`.env.production` into image layers. | `Dockerfile:13-24`, `.dockerignore`, `lib/auth/context.ts:21-29` | Multi-stage build with build-time validation skip and **no secret ENV** in the runner; `.dockerignore` `.env*` (keep `.env.example`). Full plan in `15`. |
| **SEC-011** | **Fail-open host resolution**: any host outside `APP_DOMAIN` (raw IP, Dokploy auto-domain, missing Host) resolves to *platform* context, which runs Prisma **unfiltered**. | `lib/auth/context.ts:21-29`, `lib/db/resolve-context.ts:472-473`, `lib/db/extension.ts:105-107` | Unknown host → `unknown` (404), never platform. Platform context must be explicit (`asPlatform()`), not a fallback. |

**Verification for the whole track:** the tenant-isolation suite (QA-003/004) and the authz test per route must be green before Phase 1 begins.

---

## 1. Full findings register (beyond P0)

### 🟠 High
| ID | Area | Finding | Fix |
|---|---|---|---|
| SEC-020 | Tenancy | Only **3 of 129** tenant route files run inside `withTenantContext`; the rest rely on cookie/Host fallback because `enterWith` doesn't propagate reliably across async boundaries. Nested `include`/`connect` writes aren't scoped. `upsert` is checked **after** it executes. | `defineRoute()` wrapper always runs the handler inside `runWithContext`; DMMF-generated scoped list; RLS backstop (§3); **composite FKs `(tenantId, parentId)`** so the DB itself refuses cross-tenant links. |
| SEC-021 | Sessions | Platform cookie uses `Domain=apex` (sent to every tenant subdomain) and is preferred in context resolution; logout doesn't clear it in prod (no domain on clear). Session tokens stored **plaintext** as `Session.id` (also in DB backups); raw tokens returned in JSON for web logins. Fixed 12h TTL, no idle timeout. | Host-only `__Host-` cookies; store `sha256(token)`; web never receives tokens in JSON; 30-min idle + 12h absolute; device/session list + "log out everywhere". |
| SEC-022 | Auth | Lockout bypass via email case (attempts recorded with raw email, user lookup lowercased); login timing oracle (argon2 skipped for unknown users); `/api/auth/workspaces` publicly lists every tenant (name, slug, logo). | Normalise email everywhere; dummy argon2 verify; workspace lookup by exact email after auth only. |
| SEC-023 | Rate limiting | Upstash REST only (incompatible with Dokploy's RESP Redis) and fails open; only 10 auth routes limited; demo form uses an in-memory, spoofable, per-replica `Map`. | `ioredis` + `rate-limiter-flexible`; trusted proxy IP (Traefik `X-Real-IP` / right-most trusted XFF hop); limits on all public and money routes; fail **closed** for login/OTP/reset. |
| SEC-024 | Uploads | Cloudinary signature covers only `timestamp` (upload anything, anywhere, any size); all objects are **public URLs** (incl. bank receipts and payment proofs); presigned PUTs have no size limit; `/upload/direct` buffers the full body before checking size and has no magic-byte check; no permission check. | Standardise on S3/MinIO; **private bucket** for evidence + short-lived presigned GET; presigned **POST** with `content-length-range` and content-type; magic-byte sniffing; store keys, not URLs; optional ClamAV scan in worker. |
| SEC-025 | Tenancy/Entitlements | `requireTenantActor` doesn't check tenant status/trial/maintenance; client APIs ignore `allowClientPortal` and tenant status; `allowApiAccess` unenforced; capacity checks race. | Entitlements service checked in every guard (`08`). |
| SEC-026 | Registration | Platform-assisted register returns the OTP to the admin; public self-register creates unlimited tenants/subdomains (subdomain squatting/phishing on our apex domain) and sets no trial dates (never expires). | Verified-email self-serve with trial dates; captcha (Turnstile) + per-IP/day caps; reserved/blocked slug list (use the unused `ReservedSlug` table); manual review for brand-like slugs. |
| SEC-027 | Data exposure | `/api/platform/backup` streams a full dump of **all tenants + session tokens** to the browser; `pg_dump` is missing in the image, so it returns **200 with an empty file**. Landing page publishes every active tenant's name and logo as "partners" without opt-in. | Delete the in-app backup endpoint (use Dokploy DB backups, `15`); landing partners = explicit opt-in flag. |
| SEC-028 | Headers | No CSP, HSTS, `frame-ancestors`, `Referrer-Policy`, `Permissions-Policy`, `X-Content-Type-Options`. | `next.config.ts` `headers()` + nonce-based CSP via `proxy.ts`; HSTS at Traefik too. |
| SEC-029 | Org/station scoping | Station membership (`Station.staff`) is not enforced by any API; org scope is applied to lists but not `[id]` routes; session `/correct` route is not owner-gated and doesn't check APPROVED. | Scope resolver in `defineRoute` (tenant → org set → station set) applied to every query via repository layer. |

### 🟡 Medium
- **No MFA** for any user type → TOTP for platform + tenant owners/finance (mandatory), optional for others; WhatsApp/SMS OTP step-up for high-risk actions (approve > ₦X, change bank account).
- **Temp passwords** are 8-digit numeric and never expire → one-time activation links (24h), no emailed passwords.
- **No breached-password check / max length** → k-anonymity HIBP check (or a local top-100k list), max 128 chars.
- **HTML injection in emails** (demo fields, tenant names) → `@react-email` components (already installed, unused) with escaping.
- **`http://` links** in invite/reset emails (`lib/url/tenant.ts:4` and 3 routes) → `APP_URL` with https.
- **Audit gaps**: `audit()` writes outside the transaction; success/failure inferred from action keywords; no audit on ticket resolve, receipt replacement after approval; edit audits only store the after-state; failed logins not in ActivityLog; push tokens written into audit log → audit inside the same transaction with before/after diff; outbox for derived events; redaction.
- **Error leakage**: 6 routes return `err.message`; `/api/health` returns DB error text; Prisma P2002/P2025 → 500 → typed error mapping (409/404), generic messages.
- **CSRF**: 6 mutating routes lack `requireCsrf`; `x-mobile-app: 1` skips CSRF relying on the absence of CORS; SameSite=Lax doesn't protect across tenant subdomains → mobile uses `Authorization: Bearer` only (no cookies) and CSRF is skipped **only** when no cookie is present; explicit CORS deny; session-bound CSRF tokens.
- **Retention**: Session, LoginAttempt, OtpRequest, PasswordResetToken, PendingClientRegistration, ActivityLog never purged → retention jobs (`09` §7).
- **Client self-signup** is instantly ACTIVE with wallet funding → tenant approval / KYC (L14 in `06`).
- **Paystack** one platform key collects all tenants' money; callback URL is client-supplied (open redirect) and points to non-existent pages; HMAC compare not constant-time → per-tenant subaccounts/split (ADR-PAY-01), server-built callback URLs, constant-time HMAC, `verifyTransaction` cross-check.

### ⚪ Low
`SESSION_SECRET` required but unused · unused `ReservedSlug` table · non-authoritative `Permission` table · proxy matcher skips any path with a dot · `invoiceNumber` globally unique (should be per tenant) · `resolvedHostMode` dead code reads client headers · push tokens never removed on logout/ban (privacy on shared devices).

---

## 2. Target security architecture

### 2.1 Identity & sessions
- **ADR-SEC-01: keep custom auth, hardened** (argon2id, opaque sessions and password history are already sound; the Expo app depends on the current contract). Revisit Better Auth only if we need SSO/SAML for enterprise tenants.
- Session = `sha256(token)` key, `__Host-` cookie for web, **Bearer access + rotating refresh token** for mobile, bound to a `Device` record (name, platform, last seen, push token). Logout/ban/offboard revokes the device and removes its push token.
- **MFA:** TOTP (platform: mandatory; tenant owner/finance: mandatory; others: optional). **Step-up** re-auth for: bank account changes, approvals above threshold, permission grants, exports of all data.
- **Shared station devices:** "station kiosk" mode. Device enrolled by a manager, users switch with a 4–6 digit **PIN** (rate-limited, per device), short sessions, no cross-user data on screen.

### 2.2 Authorisation v2 (RBAC + scopes + SoD + limits)
- Permission catalogue `resource:action` (e.g., `station.day:submit`, `station.day:approve`, `tender:verify`, `expense:approve`, `price:propose`, `price:approve`, `trip:settle`, `payment:post`, `payment:void`, `period:close`, `user:grant`). Web and mobile share **one** catalogue; no "any mobile permission satisfies X" equivalences.
- **Scopes:** tenant → organisation(s) → station(s) / fleet. Every query passes through a scope filter; `[id]` routes check scope after load.
- **Copy-at-assignment stays** (per AGENTS.md: role templates are not propagated to users); add a **"role drift" report** that shows users whose permissions differ from their template, so admins can re-apply deliberately.
- **SoD rules (declarative):** `tender:verify` actor ≠ day submitter; `expense:approve` ≠ submitter; `payment:post` ≠ approver for amounts > limit; `price:approve` ≠ proposer; `user:grant` cannot grant keys the actor doesn't hold and cannot target self.
- **Approval limits:** per role, per action, in ₦ (expense, payment, write-off, price deviation %).
- Owner bypass remains, but **owner actions are still audited and still subject to SoD where a second owner/finance user exists** (configurable).

### 2.3 Tenancy: defence in depth (three walls)
1. **App wall:** `defineRoute()` runs every handler inside `runWithContext({tenantId, actor, scopes})`; DMMF-generated scoped-model list (CI test fails if a `tenantId` model isn't covered); platform access only via explicit `asPlatform(reason, fn)` (audited).
2. **Schema wall:** every tenant-owned table gets `UNIQUE (tenantId, id)`; child FKs reference `(tenantId, parentId)` → cross-tenant links are **impossible at the DB level**.
3. **DB wall (RLS):** Postgres Row-Level Security policies `USING (tenant_id = current_setting('app.tenant_id')::text)` on tenant tables. The app connects as a non-owner role (`opstrack_app`, no `BYPASSRLS`) and sets `SET LOCAL app.tenant_id` at the start of each transaction (interactive transaction wrapper). Migrations run as `opstrack_owner`. Platform jobs use a separate `opstrack_platform` role with `BYPASSRLS`, only in the worker. Roll out per table, with performance tests (`supabase-postgres-best-practices` skill covers policy indexing).

### 2.4 Application hardening checklist
- Headers: CSP (nonce, `strict-dynamic`), HSTS (preload after 30 days), `frame-ancestors 'none'` (allow print views same-origin), `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (camera/geolocation **self** only, needed for the Station App).
- Input: Zod on every body/query/params (`defineRoute`), Decimal-safe money schemas (no `z.coerce.number()` for money), max sizes.
- Output: typed DTOs (`select`), never full rows; generic error messages with `requestId`.
- Webhooks: raw-body HMAC with `crypto.timingSafeEqual`, `WebhookEvent` table (provider, eventId unique, payload, processedAt), enqueue and return 200 fast, `verifyTransaction` before crediting.
- Uploads: see SEC-024.
- Secrets: only in Dokploy environment (project/service level), never in image or repo; rotation runbook (`15`); separate secrets per environment.
- Dependencies: Renovate (grouped, weekly), OSV-Scanner, `npm audit --omit=dev` gate on high/critical, Trivy image scan.
- Logging: pino redaction (`authorization`, `cookie`, `token`, `password`, `otp`, `accountNumber`), `requestId`/`tenantId`/`actorId` on every line, security events (login fail/lock, permission change, export, impersonation) shipped to the alerting stack.

### 2.5 Platform-staff access to tenant data
- **Support impersonation ("view as")**: time-boxed (30 min), reason required, tenant owner notified, persistent banner, **read-only by default**, everything audited with `actorType=PLATFORM_USER` + `impersonating=userId`.
- Platform users can be **suspended/offboarded** (missing today).

---

## 3. Privacy: Nigeria Data Protection Act 2023 + GAID 2025

GAID was issued 20 Mar 2025 and took effect **19 Sep 2025**. OpsTrack is a **processor** for tenants' data (staff, clients, drivers) and a **controller** for its own platform users, leads and billing. Large tenant counts may make OpsTrack a **Data Controller/Processor of Major Importance (DCPMI)**, which carries registration, DPO and audit-return duties. **Confirm with counsel.**

| Requirement | Action | Owner |
|---|---|---|
| Lawful basis & notice | Privacy notice (platform + tenant-facing template); in-app notices at data capture (driver ID photos, GPS) | DPO |
| DPO | Appoint a DPO (or outsourced), publish contact | Mgmt |
| ROPA | Record of processing activities per module (staff, clients, drivers, payments, AI) | DPO + Eng |
| DPIA | Before: AI features (`12`), GPS tracking of drivers, ID document storage, risk scoring of staff | DPO |
| Data subject rights | Export/delete/rectify flows: tenant admin tools + platform process; SLA 30 days | Eng |
| Processor contracts | DPA template for tenants; sub-processor list (hosting, email, SMS/WhatsApp BSP, Paystack, Anthropic, Sentry/GlitchTip) | Legal |
| Cross-border transfers | Hosting location decision (ADR-INF-01); assess transfers for AI (Anthropic), email, error tracking; transfer instruments where needed | DPO |
| Security of processing | This file §2 + `15` backups + access reviews quarterly | Eng |
| Breach notification | Incident runbook: notify NDPC within 72h where required; notify tenants without undue delay | Eng + DPO |
| Retention | Retention schedule (§4) enforced by jobs | Eng |
| Registration/audit | DCPMI assessment; annual compliance audit returns if designated | DPO |

**PII inventory (initial):** staff names/emails/phones; client company data (RC number, contacts); client drivers (name, phone, licence, **ID card photo**, driver photo, PIN); transporter KYC documents; GPS coordinates (stations, deliveries, check-ins); bank account numbers (tenant/business); IP/UA logs; AI conversation logs.

---

## 4. Retention schedule (proposed, confirm with counsel/finance)

| Data | Retention | Mechanism |
|---|---|---|
| Financial records (ledger, invoices, payments, receipts) | 6 years after period end | archive partitions; no deletion before |
| Operational records (station days, dips, trips) | 6 years | partitioning by month |
| Activity/audit logs | 2 years hot, 6 years cold archive | monthly partitions + export to object storage |
| Sessions (expired), OTPs, reset tokens, login attempts | 30–90 days | daily purge job |
| Pending registrations | 7 days | daily purge |
| AI messages | 90 days (configurable per tenant) | daily purge; `AiInteraction` metrics kept |
| Driver ID photos | while driver active + 1 year | lifecycle job + object deletion |
| Deleted tenant data | 30 days grace, then purge (backups expire per backup policy) | L1 in `06` |

---

## 5. Regulatory & fiscal compliance (product features, not paperwork)

| Regime | What it means for OpsTrack | Plan |
|---|---|---|
| **NRS (ex-FIRS) e-invoicing / MBS** | Large taxpayers (> ₦5bn turnover) were already live with enforcement reported from 2026; medium/emerging dates vary by source (2026–2028). Integration goes through licensed **System Integrators / Access Point Providers** (REST); each validated invoice gets an **IRN + QR code**; TIN required. | Add TIN, VAT fields, IRN/QR to invoice model now; adapter interface `EInvoiceProvider`; partner with an APP when the first enterprise tenant needs it (ADR-FIS-01). Applies to fleet product invoices, client invoices, haulage invoices. |
| **VAT / WHT** | Product and haulage invoices need VAT and withholding-tax handling. | Tax rules engine (rate tables by product/service, tenant-level defaults). |
| **NMDPRA** | Sept 2026 circular: immediate calibration and verification of dispensers and totalisers; under-dispensing can cost the licence. 2025 draft safety rules covered tank integrity testing and pump calibration. | **Calibration & litre-test log** per nozzle (date, test volume, measured, deviation, certificate photo), **tank calibration (strapping) charts**, alerts when calibration is due; exportable compliance pack per station. Verify the current gazetted requirements before building report formats. |
| **Paystack / payments** | Funds of multiple tenants through one merchant account is a settlement/licensing risk. | Paystack **subaccounts + split** per tenant or per-tenant keys stored encrypted (ADR-PAY-01); Dedicated Virtual Accounts for B2B wallet funding. |

Sources: [NRS e-invoicing timeline (Sovos)](https://sovos.com/regulatory-updates/vat/nigeria-nrs-publishes-e-invoicing-timeline/), [E-invoicing explainer (TechCabal)](https://techcabal.com/2026/04/16/all-you-need-to-know-about-e-invoicing-in-nigeria/), [Vanguard on enforcement](https://www.vanguardngr.com/?p=2899728), [KPMG flash (Feb 2026)](https://kpmg.com/kpmg-us/content/dam/kpmg/taxnewsflash/pdf/2026/02/nigeria-feb18-2026.pdf), [NMDPRA under-dispensing circular (Nairametrics)](https://nairametrics.com/2026/09/22/nmdpra-threatens-licence-revocation-for-petrol-stations-under-dispensing-products/), [NMDPRA safety regulations engagement (ThisDay)](https://www.thisdaylive.com/2025/08/06/nmdpra-engages-stakeholders-on-downstream-safety-mulls-exit-guidelines-for-filling-stations), [GAID 2025 (NDPC)](https://ndpc.gov.ng/wp-content/uploads/2025/07/NDP-ACT-GAID-2025-MARCH-20TH.pdf), [GAID insights (DLA Piper)](https://privacymatters.dlapiper.com/2025/06/nigeria-ndpc-issues-gaid-key-compliance-insights/), [GAID review (KPMG)](https://assets.kpmg.com/content/dam/kpmg/ng/pdf/2025/05/Review%20of%20the%20NDPA%20General%20Application%20and%20Implementation%20Directive%20GAID%202025.pdf).

---

## 6. Security operations
- **Threat model** (STRIDE) per surface using `claude-security` `threat-model` + wshobson `stride-analysis-patterns`; refresh each phase.
- **Pen test** before GA of the revamp (external), then annually.
- **Access reviews** quarterly (platform staff, tenant owners prompted to review their users).
- **Incident response runbook**: severity matrix, on-call rotation, comms templates, NDPC notification decision tree.
- **Security alerts** routed to the shared alerting service (`15`): auth anomalies, permission escalations, cross-tenant 404 spikes, webhook signature failures, mass export.
- **Bug bounty / security.txt** once stable.
