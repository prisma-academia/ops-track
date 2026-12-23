-- COM-004: per-client low-balance alert (prepaid). Additive only.
-- AlterTable
ALTER TABLE "Client" ADD COLUMN     "lowBalanceAlertAmount" DECIMAL(18,2),
ADD COLUMN     "lowBalanceAlertedAt" TIMESTAMP(3);
