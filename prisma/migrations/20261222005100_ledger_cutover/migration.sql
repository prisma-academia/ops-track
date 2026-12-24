-- DM-009: per-tenant ledger cut-over date
-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN     "ledgerCutoverDate" DATE;

