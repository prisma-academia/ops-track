# Runbook: converting a table to monthly partitions (DM-010)

Plan reference: `todov1/09` §7 and `todov1/14`. Candidates: `stock_movements`,
`ActivityLog`, `OutboxEvent`, `notification_deliveries`, `AiInteraction`,
and `journal_lines` (needs a date column first, see below).

Do this when the console's **Backups → Large tables and partitions** card shows
"Time to convert" (about 20 million rows), or when autovacuum on the table keeps
falling behind. Not before: partitioning adds planning cost to small tables.

## What already runs

- SQL function `opstrack_ensure_monthly_partitions(parent regclass, months_ahead int)`
  (migration `20261227003000_view_as_role_drift_partitions`). For a range-partitioned
  table it creates `<table>_pYYYYMM` for this month and the next `months_ahead`
  months if missing. For a table that is not partitioned it does nothing.
- Worker job `partition-maintenance` (daily 04:15, Lagos) calls it with 3 months
  ahead for every converted candidate, and sends a weekly P3 alert while a table
  is over the threshold and not converted.

## Before you start

1. Take a fresh backup and confirm a restore drill passed recently (`backup-restore.md`).
2. Pick a quiet window. The copy below rewrites the table; writes to it must stop
   (put the platform in maintenance from the console Operations page).
3. Check the table's extras in `prisma/migrations`: triggers (the audit log has
   `audit_immutable` and `audit_no_truncate`), row level security policies
   (`notification_deliveries`, `AiInteraction`) and composite foreign keys
   (`notification_deliveries_tenant_message_fkey`). Each must be recreated on the
   new table.

## Steps (example: `stock_movements` on `recordedAt`)

Write these as a normal migration folder so every environment gets the same change,
then run `npm run -s db:check-drift`.

```sql
-- 1. New partitioned parent with the same columns. The primary key must include the partition key.
CREATE TABLE "stock_movements_new" (LIKE "stock_movements" INCLUDING DEFAULTS INCLUDING GENERATED)
  PARTITION BY RANGE ("recordedAt");
ALTER TABLE "stock_movements_new" ADD PRIMARY KEY ("id", "recordedAt");

-- 2. One partition per month of existing data, plus the months ahead.
--    (Repeat for each month from the oldest row; a DEFAULT partition catches stragglers.)
CREATE TABLE "stock_movements_new_default" PARTITION OF "stock_movements_new" DEFAULT;

-- 3. Copy, swap names, recreate indexes, foreign keys, triggers and policies.
INSERT INTO "stock_movements_new" SELECT * FROM "stock_movements";
ALTER TABLE "stock_movements" RENAME TO "stock_movements_old";
ALTER TABLE "stock_movements_new" RENAME TO "stock_movements";
-- recreate the @@index entries from schema.prisma here (they become partitioned indexes)

-- 4. Create the regular monthly partitions going forward.
SELECT "opstrack_ensure_monthly_partitions"('"stock_movements"'::regclass, 3);
```

Then:

1. Compare row counts between `stock_movements` and `stock_movements_old`.
2. Leave the platform in maintenance until the smoke checks pass, then lift it.
3. Drop `stock_movements_old` in a later migration, after a week of normal running.

## Prisma and the drift gate

Prisma cannot describe a partitioned table. The model stays as it is; the primary
key in `schema.prisma` stays `@id` on `id`. Add the table's partition key and the
widened primary key to `DB_ONLY` in `prisma/check-drift.mjs` so the drift gate
treats them as database-only, the same way the journal triggers are treated.

## `journal_lines`

`journal_lines` has no date column. Partitioning it needs `entryDate` copied from
`journals` onto each line first (a schema change and a backfill), and the
journal immutability and balance triggers recreated. Plan this separately.

## Retention

Old partitions can be detached and archived instead of deleted row by row
(`todov1/10` §4). The audit log must still go through the archive-then-purge
rules (2 years hot, 6 years cold); never drop an audit partition without the
archive.
