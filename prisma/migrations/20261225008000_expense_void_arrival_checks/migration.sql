-- FIN-004: void an approved expense with a reversing entry.
-- AlterEnum
ALTER TYPE "ExpenseStatus" ADD VALUE 'VOIDED';

-- AlterTable
ALTER TABLE "expenses" ADD COLUMN     "voidReason" TEXT,
ADD COLUMN     "voidedAt" TIMESTAMP(3),
ADD COLUMN     "voidedById" TEXT;

-- INV-001 (US-5.1): arrival checks on receipts.
-- AlterTable
ALTER TABLE "waybill_allocations" ADD COLUMN     "arrivalCheckedById" TEXT,
ADD COLUMN     "arrivalNotes" TEXT,
ADD COLUMN     "arrivalPhotoKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "sealIntact" BOOLEAN,
ADD COLUMN     "sealNumbers" TEXT[] DEFAULT ARRAY[]::TEXT[];
