# Database backups and restore drills (OPS-008)

Plan reference: `todov1/15-dokploy-deployment.md` §12. Targets: **RPO 24 h, RTO 2 h**.

The app does not take backups itself (the old `/api/platform/backup` route was
removed in OPS-013). Dokploy backs up the Postgres database to object storage;
the app's worker checks every morning that a recent backup exists, and the
console keeps a log of restore drills with the measured recovery time.

Host names, bucket names and keys live only in Dokploy and in the private ops
notes, never in this repository.

## 1. Set up the backup (once per environment)

1. In Dokploy, open the `opstrack` database (or the shared Postgres service it
   lives on) → **Backups** → add a destination: the S3-compatible bucket for
   database backups, with a key that can write only to that bucket.
   Use one prefix per environment, e.g. `opstrack/production/`.
2. Schedule: daily at 02:00 Africa/Lagos (`0 1 * * *` if the scheduler runs in
   UTC). Keep the latest 14. Turn on server-side encryption on the bucket.
3. Bucket lifecycle: keep one backup per month for 12 months (copy or tag the
   first backup of each month; the daily ones expire after 14 days).
4. Dokploy → **Notifications**: send "Database Backup" success and failure to
   the ops alert channel.
5. Take one manual backup now and check it appears in the bucket.

## 2. Turn on the freshness check (worker)

Set on the **worker** app (a read-only key is enough; it only lists):

| Variable | Example | Notes |
|---|---|---|
| `BACKUP_S3_BUCKET` | `opstrack-backups` | switches the check on |
| `BACKUP_S3_PREFIX` | `opstrack/production/` | the folder Dokploy writes to |
| `BACKUP_S3_ENDPOINT` | `https://s3.example.com` | falls back to `S3_ENDPOINT` |
| `BACKUP_S3_REGION` | `auto` | falls back to `S3_REGION` |
| `BACKUP_S3_ACCESS_KEY_ID` / `BACKUP_S3_SECRET_ACCESS_KEY` | | read-only; fall back to `S3_*` |
| `BACKUP_MAX_AGE_HOURS` | `26` | older than this pages on-call |
| `BACKUP_MIN_BYTES` | `1024` | smaller than this counts as a failed dump |
| `NTFY_URL` / `NTFY_TOPIC` / `NTFY_TOKEN` | | where the P1 alert goes |

The `backup-freshness` job runs daily at 09:00 Lagos. If the newest backup is
missing, too old or too small, it sends a P1 alert and the job shows as
failed in **Console → Operations**. **Console → Backups** shows the same check
live. Use **Run now** on the job after changing the settings.

### Queue Redis and Dokploy self-backup checks (`15` §12 rows 2 and 4)

Two more daily worker jobs watch the rest of the backup set:

| Job | When | Needs | Alerts |
|---|---|---|---|
| `redis-persistence` | 09:05 | `QUEUE_REDIS_URL` (else `REDIS_URL`) | P2 when neither AOF nor snapshots are on, the last disk write failed, or AOF is off and the last snapshot is over 26 h old |
| `dokploy-backup-freshness` | 09:10 | the `BACKUP_S3_*` settings above plus `BACKUP_DOKPLOY_S3_PREFIX` | P2 when Dokploy's own backup (its database and `/etc/dokploy`) is missing, old or tiny |

The Redis check only reads `INFO persistence` (and `CONFIG GET save` when the
server allows it); it never changes the Redis config. To fix a failure, turn
on `appendonly yes` on the queue Redis and keep the Dokploy volume backup for
its data volume. For Dokploy, open **Settings → Backups** in Dokploy and point
it at the same bucket under the prefix you set in `BACKUP_DOKPLOY_S3_PREFIX`
(for example `dokploy/`).

### Alerts that could not be sent

An alert that passes the dedupe and rate limit but cannot reach ntfy (ntfy
down, a network error) is queued in Redis (`ops-alert:queue`, at most 200;
in process memory without Redis). The `ops-alert-retry` job (every 5 min)
sends the waiting ones again with a "Delayed" note, oldest first. An alert
that still fails after 6 attempts, or is a day old, is dropped and logged as
`ops_alert_dropped`: search the logs for it after an ntfy outage.

## 3. Restore drill (quarterly, and after any change to the backup set-up)

Record the start time when you begin step 1 and the finish time when step 6
is done. That difference is the RTO.

1. **Get the backup.** Download the newest file for the environment from the
   bucket (the console's Backups page shows its key).
2. **Scratch database.** Create an empty database on a non-production server
   (never on top of the live one), e.g. `opstrack_drill_YYYYMMDD`.
3. **Restore.** Dokploy writes a gzipped plain or custom-format dump:
   - plain: `gunzip -c backup.sql.gz | psql "$SCRATCH_URL" -v ON_ERROR_STOP=1`
   - custom: `pg_restore --no-owner --no-privileges -d "$SCRATCH_URL" backup.dump`
4. **Migrations.** `DATABASE_URL="$SCRATCH_URL" npx prisma migrate status`
   must report the schema up to date with no failed migrations.
5. **Row counts.** Run on the restored copy and on production (read replica or
   a read-only role) and compare. Production will have moved on since the
   backup, so expect small increases only:

   ```sql
   SELECT 'Tenant' AS t, count(*) FROM "Tenant"
   UNION ALL SELECT 'TenantUser', count(*) FROM "TenantUser"
   UNION ALL SELECT 'stations', count(*) FROM stations
   UNION ALL SELECT 'sales_logs', count(*) FROM sales_logs
   UNION ALL SELECT 'waybills', count(*) FROM waybills
   UNION ALL SELECT 'journals', count(*) FROM journals
   UNION ALL SELECT 'journal_lines', count(*) FROM journal_lines
   UNION ALL SELECT 'client_wallet_ledgers', count(*) FROM client_wallet_ledgers
   UNION ALL SELECT '_prisma_migrations', count(*) FROM _prisma_migrations;
   ```

   The ledger must still balance on the copy:
   `SELECT count(*) FROM (SELECT "journalId" FROM journal_lines GROUP BY "journalId" HAVING sum(debit) <> sum(credit)) x;` → `0`.
   **Automated check (steps 4 and 5).** After `prisma migrate deploy` on the
   scratch database, set `RESTORE_DRILL_DATABASE_URL` (the scratch URL) on the
   worker and run the `restore-drill-check` job from Console → Operations →
   Scheduled jobs → *Run now*. Its result lists any failed or missing
   migration, the live and restored count of each key table (5% tolerance),
   and the number of unbalanced journals on the copy; `ok: true` means steps
   4 and 5 passed. It only reads both databases. Unset the variable when the
   drill is over.
6. **Smoke.** Start the app image against the scratch database (staging-style
   env, no SMTP or payments keys) and check: `/api/health/ready` is 200, a
   platform admin can sign in, one tenant dashboard loads.
7. **Record it.** Console → **Backups** → *Record a restore drill*: the file,
   the start and finish times, and which checks passed. Note anything that
   slowed you down. A drill passes only if every check passed.
8. **Clean up.** Drop the scratch database and delete the downloaded file.

If the RTO is over 2 hours, or any check failed, open a ticket with the notes
before the next drill.

## 4. Real restore (incident)

Same steps as the drill, restoring into a new database, then point
`DATABASE_URL` of the web and worker apps at it and redeploy. Keep the broken
database until the incident review is done. For one workspace only, use the
tenant-level restore below instead.

## 5. Tenant-level restore (one workspace, e.g. a station deleted by mistake)

1. Restore the newest backup from before the mistake into a scratch database,
   as in drill steps 1 to 4 (same migrations as live).
2. Set `RESTORE_DRILL_DATABASE_URL` to the scratch database on the **web** app
   (read only is enough for the preview; the copy reads only from it).
3. **Preview** (console staff with `platform.settings:write`):
   `POST /api/platform/operations/tenant-restore/preview` with
   `{ "tenantId": "<id>", "tables": ["stations", "tanks"] }` (leave `tables`
   out to scan every table with a `tenantId` column). For each table it shows
   the workspace's rows in the backup and in live, and up to 50 ids that are
   only in the backup. Tables over 20,000 rows are marked `truncated`: name
   them alone, or work in smaller id batches.
4. **Copy back**, parents first (for a station: `stations`, then `tanks`,
   `pumps`, `nozzles`, then the day and stock tables):
   `POST /api/platform/operations/tenant-restore/copy` with
   `{ "tenantId": "<id>", "table": "stations", "ids": ["…"], "reason": "…" }`,
   at most 500 ids per call. Only rows whose `tenantId` is that workspace's
   are read; rows live still has are left alone, so a repeat changes
   nothing. A foreign key error means a parent row is still missing: copy it
   first.
5. Child tables without a `tenantId` column (see `UNSCOPED_CHILDREN` in
   `lib/db/scoped-models.ts`) are not covered; copy them with SQL against the
   two databases, filtered by the parent ids you restored.
6. Check the workspace's screens, then unset `RESTORE_DRILL_DATABASE_URL` and
   drop the scratch database. Both calls are in the platform audit log
   (`ops.tenant_restore.preview` / `ops.tenant_restore.copy`, with the ids).

Ledger rows (`journals`, `journal_lines`) can be copied back like any other,
but prefer re-running the source sync (station day, payment) when one
exists: it posts with today's rules and keeps the trail.
