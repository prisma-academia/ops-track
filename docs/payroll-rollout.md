# Payroll production rollout

Additive database change only: new `ExpenseCategory` value `SALARY` and nullable `expenses.payeeUserId`. No backfill or updates to existing rows.

## Deploy order

1. Take a full database backup.
2. Run `npx prisma migrate deploy` (or your normal production migrate path). Do not use `prisma db push` on production.
3. Deploy the application build after the migration succeeds.
4. Roll back by redeploying the previous app version. Leave the enum value and column in place if any payroll rows exist.

## Smoke checks after deploy

- Record a **Payroll** station expense with a staff payee; approve once → exactly one `SALARY_PAYMENT` outflow linked by `expenseId`; approving again does not create a second ledger row.
- Log **Station Payroll** from fleet outgoing payments → one approved expense and one `SALARY_PAYMENT` row in a single action.
- Approve a normal (non-payroll) station expense → ledger category remains `STATION_EXPENSE`.
- Confirm sales logs, orders, and historical expense totals are unchanged (spot-check counts or sums before/after on a staging clone).