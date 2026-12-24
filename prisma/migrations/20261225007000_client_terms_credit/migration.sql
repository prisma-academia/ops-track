-- FIN-001/002/003: per-client payment terms and hold days; wallet credit applied to invoices
-- AlterEnum
ALTER TYPE "ClientWalletLedgerType" ADD VALUE 'CREDIT_APPLIED';

-- AlterTable
ALTER TABLE "Client" ADD COLUMN     "holdAfterDays" INTEGER NOT NULL DEFAULT 7,
ADD COLUMN     "paymentTermsDays" INTEGER NOT NULL DEFAULT 14;
