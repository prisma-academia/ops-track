-- Payroll: additive enum value and nullable payee (no data backfill)
DO $$ BEGIN
  ALTER TYPE "ExpenseCategory" ADD VALUE 'SALARY';
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "expenses" ADD COLUMN IF NOT EXISTS "payeeUserId" TEXT;

DO $$ BEGIN
  ALTER TABLE "expenses"
    ADD CONSTRAINT "expenses_payeeUserId_fkey"
    FOREIGN KEY ("payeeUserId") REFERENCES "TenantUser"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS "expenses_payeeUserId_idx" ON "expenses"("payeeUserId");