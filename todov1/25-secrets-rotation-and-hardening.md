# 25 · Secrets rotation runbook and Dokploy hardening checklist (OPS-014)

> Generic on purpose: this repository is public. Hostnames, IPs, panel URLs and
> real values live only in the git-ignored `todov1/private/` notes and in
> Dokploy itself.

## 1. Rules

- Secrets live only in Dokploy environment variables (per application) and in
  each developer's git-ignored `.env`. Never in git, build args, image layers or
  logs. `.dockerignore` excludes `.env*`. Build-time values are only
  `NEXT_PUBLIC_*` (public by definition).
- Staging and production never share a value.
- The web, worker and bootstrap applications of one environment must hold the
  same value for every secret they share. Update all three, then redeploy in the
  order **bootstrap → web → worker**.
- Rotate:
  - immediately when a secret may have leaked or when someone with access leaves;
  - every 12 months for everything else.
  - The table below gives tighter schedules where needed.
- After every rotation, add a line to the private ops log: date, secret,
  reason, who. Never record the value.

## 2. Per-secret procedure

"Redeploy" means redeploying the applications that use the secret, in the order above.

| Secret | Used by | What rotation breaks | Procedure | Schedule |
|---|---|---|---|---|
| `DATABASE_URL` / `MIGRATE_DATABASE_URL` / `DIRECT_DATABASE_URL` password | web, worker, bootstrap | New connections with the old password fail. Open pool connections keep working until they reconnect. | Quiet window. `ALTER ROLE … PASSWORD …` for the role, update env in all three apps, redeploy web and worker immediately. Rotate the migration role separately; only bootstrap uses it. | 12 months; at once on staff exit |
| Redis password (`REDIS_URL`, `QUEUE_REDIS_URL`) | web, worker | New connections fail. Existing clients stay authenticated. | Set the new password on the environment's own Redis (never a shared instance without its owner), update env, redeploy, persist the Redis config. Rate-limit and cache keys survive. | 12 months |
| `OTP_PEPPER` | web | Sign-up and sign-in codes already sent (valid 5 minutes) stop matching. Users request a new code. **While `SECRETS_ENCRYPTION_KEY` is unset, it also keys the stored authenticator seeds (ID-005): rotating it makes staff re-enrol two-step sign-in.** Set `SECRETS_ENCRYPTION_KEY` first to decouple them. | Quiet window. Update env, redeploy web. | 12 months |
| `SESSION_SECRET` | none (validated at boot only) | Nothing today: sessions are random tokens stored as SHA-256 hashes (SEC-012) and need no secret. | Change freely. To sign everyone out instead, see §3. If DOM-005 (cross-host hand-off) starts signing tokens with it, update this row. | — |
| `CRON_SECRET` | web (`/api/platform/cron/*`) | External callers of the cron routes get 401. The worker runs jobs itself and is unaffected. | Update env and every external caller together, then redeploy web. | 12 months |
| `YUSR_SECRET_KEY` | web, worker | Checkout and verification calls fail until the new key is live. The key prefix decides live or test mode, so never swap one for the other by accident. | Create the new key in the Yusr dashboard, update env, redeploy, check one test checkout or the console's billing status, then revoke the old key. | 12 months; at once on exposure |
| `YUSR_WEBHOOK_SECRET` | web (api host) | Webhooks signed with the other secret are refused (400). Yusr retries for about 22 h, and stored events are re-run by the `webhook-retry` job (ARCH-013). | Rotate in Yusr and update env at the same time, then redeploy web. Afterwards check the console's billing exceptions queue. | 12 months |
| `PAYSTACK_SECRET_KEY` (legacy tenant collections) | web | API calls and webhook signature checks (same key) fail during the switch. | Rotate in Paystack, update env, redeploy web, then check the Paystack webhook log for failures to replay. | 12 months |
| `TURNSTILE_SECRET_KEY` | web | Sign-up captcha checks fail until it matches the site key's secret. | Rotate in Cloudflare, update env, redeploy web, then test one sign-up on staging. | 12 months |
| `SMTP_PASS` / `RESEND_API_KEY` | worker (outbox), web | Mail sending fails. Queued mail stays in the outbox and is retried. | Create the new credential, update env, redeploy, send a test mail, then revoke the old one. Check the console's dead outbox events. | 12 months |
| `ANTHROPIC_API_KEY` | web, worker | AI features fail. The morning brief falls back to its template. | Create the new key in the Claude Console, update env, redeploy, then delete the old key. | 12 months; at once on exposure |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | web, worker | Uploads and downloads fail. | Create a second access key, update env, redeploy, check one upload, then delete the old key. | 12 months |
| `CLOUDINARY_API_SECRET` (legacy uploads, removed by SEC-015) | web | Signed uploads fail. | Rotate in Cloudinary, update env, redeploy web. | Until removed |
| `SENTRY_DSN` (GlitchTip) | web, worker | Error reports stop until updated. Not a high-value secret. | Create a new client key in GlitchTip, update env, redeploy, then disable the old key. | On exposure |
| `NTFY_TOKEN` | worker | Alerts stop. | Issue a new token, update env, redeploy worker, send a test alert. | 12 months |
| `PLATFORM_ADMIN_PASSWORD` | bootstrap (seed) | Nothing by itself. The seed sets the password only when it creates the admin, or when `RESET_ADMIN_PASSWORD=true`. | Change it in the console (change-password). If the password is lost, set the new value plus `RESET_ADMIN_PASSWORD=true` on bootstrap, redeploy bootstrap, then **remove** the flag. | On staff exit |
| `SECRETS_ENCRYPTION_KEY` | web (`lib/crypto/secret-box.ts`): encrypts staff authenticator seeds (ID-005). Optional: falls back to a key derived from `OTP_PEPPER` | Setting it for the first time, or changing it, makes existing seeds unreadable: affected staff sign in with a recovery code or get an admin reset, then enrol again. | Set it once before staff enrol. Later: announce, rotate, reset MFA for staff (console → user → Reset two-step sign-in). A re-encrypt script comes when more secrets use it. | Only on compromise |
| Dokploy API keys (personal, in local `.env`) | operators' tools | Scripts using the old key get 401. | Create a new key in the Dokploy profile, update your `.env`, then delete the old key. | 6 months; at once on exit |

## 3. Incident playbooks

**Database dump or backup exposed.**
- Exposure is limited by design:
  - sessions are stored as hashes (SEC-012);
  - passwords are argon2id;
  - OTPs are peppered hashes;
  - webhook payloads hold no card data.
- Still:
  1. rotate the database password;
  2. rotate `OTP_PEPPER`;
  3. sign everyone out (below);
  4. rotate any provider keys that were stored in the database (integration settings);
  5. follow the breach-notification duty in `10` §3: NDPC within 72 hours where required, and affected tenants without undue delay.

**Sign everyone out** (or one tenant or user):

```sql
-- everyone
UPDATE "Session" SET "revokedAt" = now() WHERE "revokedAt" IS NULL;
-- one tenant (admins + client portal)
UPDATE "Session" SET "revokedAt" = now() WHERE "revokedAt" IS NULL AND "tenantId" = '<tenant id>';
```

The app also does the per-tenant revocation itself when a tenant is suspended
or archived, and the per-user revocation on password change.

**A provider key appears in a log, a ticket or a chat.**
- Rotate it straight away (§2).
- Then find out how it got there, fix the leak, and add the pattern to the
  logger's redaction list (`lib/logger.ts`).

## 4. Dokploy hardening checklist

Review at every production release and at least quarterly.

- [ ] Every Dokploy user has 2FA enabled. Accounts are personal, never shared.
- [ ] Members have project-scoped permissions only. Production deploy rights are limited to named people.
- [ ] API keys are personal, listed, and removed when someone leaves (see §2).
- [ ] Dokploy and Traefik are on a supported version. Release notes are checked before upgrading.
- [ ] The panel is not exposed beyond what operators need (allowlist or VPN where possible). The Traefik dashboard is off.
- [ ] Host SSH: key-only authentication, no root password login. Firewall allows only HTTP, HTTPS and SSH.
- [ ] The Docker socket is not mounted into application containers.
- [ ] Production applications have auto-deploy **off**. Deploys come from the reviewed branch or tag only.
- [ ] Staging and production are separate Dokploy projects with separate databases, Redis and secrets.
- [ ] No secrets in build args or the Dockerfile. Each environment's variables are reviewed for unused or stale entries.
- [ ] Database backups run, go off-host, and a restore drill has been done (OPS-008).
- [ ] Dokploy's own configuration database is backed up.
- [ ] Health checks are configured, and the update/rollback config is set (OPS-006).
- [ ] Registry credentials are scoped to pull and push for this project only.
- [ ] Log retention is set. Logs are checked for secrets after changes to logging.
- [ ] Let's Encrypt certificates renew (check expiry dates in the monitor).
