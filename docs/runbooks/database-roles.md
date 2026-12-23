# Database roles and the row level security wall (ARCH-012)

Plan references: `todov1/15` (deployment, roles) and `todov1/16` item 5.

The tenant guard in the app (`lib/db/extension.ts`) is the first wall. The
second is composite `(tenantId, parentId)` foreign keys; the third is Postgres
row level security (RLS) on the pilot tables (`lib/db/rls-contexts.ts`).

**RLS policies only bind a role that is not a superuser, has no `BYPASSRLS`
and does not own the tables** (or the tables use `FORCE ROW LEVEL SECURITY`).
Until the app runs as such a role the policies are inert, whatever the console
switches say. Console → Operations → *Database tenant walls* shows which case
applies (`GET /api/platform/operations/tenant-walls`).

## 1. Roles

| Role | Login | Privileges | Used by |
|---|---|---|---|
| `opstrack_owner` | yes | Owns the schema and tables | `prisma migrate deploy` only |
| `opstrack_app` | yes | DML only, **no `BYPASSRLS`** | Web app and worker (`DATABASE_URL`) |
| `opstrack_platform` | yes | DML + `BYPASSRLS` | Worker jobs that must cross tenants, once RLS is on everywhere |

## 2. Create them (once per database, as an admin)

Use a password manager for the passwords; never paste them into tickets or
this repository.

```sql
CREATE ROLE opstrack_owner LOGIN PASSWORD '<from the vault>';
CREATE ROLE opstrack_app LOGIN PASSWORD '<from the vault>' NOBYPASSRLS;
CREATE ROLE opstrack_platform LOGIN PASSWORD '<from the vault>' BYPASSRLS;

REVOKE CONNECT ON DATABASE opstrack FROM PUBLIC;
GRANT CONNECT ON DATABASE opstrack TO opstrack_owner, opstrack_app, opstrack_platform;

-- Hand the existing schema to the owner (run as the current owner).
REASSIGN OWNED BY CURRENT_USER TO opstrack_owner;

GRANT USAGE ON SCHEMA public TO opstrack_app, opstrack_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO opstrack_app, opstrack_platform;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO opstrack_app, opstrack_platform;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO opstrack_app, opstrack_platform;

-- Tables made by later migrations get the same grants.
ALTER DEFAULT PRIVILEGES FOR ROLE opstrack_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO opstrack_app, opstrack_platform;
ALTER DEFAULT PRIVILEGES FOR ROLE opstrack_owner IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO opstrack_app, opstrack_platform;
ALTER DEFAULT PRIVILEGES FOR ROLE opstrack_owner IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO opstrack_app, opstrack_platform;
```

## 3. Switch the app over

1. Take a backup (`backup-restore.md`).
2. Set the migration connection (the one `prisma migrate deploy` uses) to
   `opstrack_owner`, and `DATABASE_URL` on the web app and worker to
   `opstrack_app`.
3. Deploy. Check `/api/health/ready`, sign in, open a station day.
4. Console → Operations → *Database tenant walls*: the role line must say
   **policies apply**.
5. Turn on one RLS switch for one pilot workspace (Operations → switches),
   then use its notifications inbox and client invoices. Watch the logs for
   `permission denied` or empty lists.

Roll back by pointing `DATABASE_URL` at the previous role; nothing in the
schema changes.

## 4. Composite foreign keys

They are added `NOT VALID`, so new rows are checked at once and old rows are
not. Validate each one after the nightly integrity scan shows no
cross-workspace finding for that relation:

```sql
ALTER TABLE "client_invoices" VALIDATE CONSTRAINT "client_invoices_tenant_client_fkey";
```

A validated constraint shows as *validated* on the console card, and the
nightly integrity scan stops scanning that relation (the database already
refuses it).
