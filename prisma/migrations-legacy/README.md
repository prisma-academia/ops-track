# Legacy migrations (pre-baseline)

These seven migrations were written while the database was managed with
`prisma db push`, so they never matched the full schema (for example,
`client_wallet_ledgers` is not created by any of them). They are kept here
for history only and are **not** read by Prisma.

`prisma/migrations/20261222000000_baseline` is generated from the schema at
commit `076b8ac` (the last `db push` state). See `todov1/24` decision D-17
for the one-time runbook to mark it as applied on existing databases.
