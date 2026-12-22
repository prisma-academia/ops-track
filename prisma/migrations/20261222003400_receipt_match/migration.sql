-- INV-001: three-way match result on receipts.
-- CreateEnum
CREATE TYPE "ReceiptMatchStatus" AS ENUM ('RECONCILED', 'DISPUTED');

-- AlterTable
ALTER TABLE "waybill_allocations" ADD COLUMN     "matchSnapshot" JSONB,
ADD COLUMN     "matchStatus" "ReceiptMatchStatus",
ADD COLUMN     "matchedAt" TIMESTAMP(3);

