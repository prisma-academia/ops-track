-- R2-2 (EXC-001): staff repayments of cash shortages charged to them (cash posts Dr 1000 / Cr 1210).
-- STN-002: waybill discharge dips entered in cm through the strapping chart. Additive only.
-- CreateEnum
CREATE TYPE "StaffRepaymentMethod" AS ENUM ('CASH', 'PAYROLL_DEDUCTION');

-- AlterTable
ALTER TABLE "waybill_dippings" ADD COLUMN     "afterDipCm" DECIMAL(8,2),
ADD COLUMN     "afterWaterCm" DECIMAL(8,2),
ADD COLUMN     "beforeDipCm" DECIMAL(8,2),
ADD COLUMN     "beforeWaterCm" DECIMAL(8,2),
ADD COLUMN     "chartVersion" INTEGER;

-- CreateTable
CREATE TABLE "staff_receivable_repayments" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "stationId" TEXT,
    "amount" DECIMAL(14,2) NOT NULL,
    "paidOn" DATE NOT NULL,
    "method" "StaffRepaymentMethod" NOT NULL,
    "note" TEXT,
    "journalId" TEXT,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_receivable_repayments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "staff_receivable_repayments_tenantId_userId_idx" ON "staff_receivable_repayments"("tenantId", "userId");

-- CreateIndex
CREATE INDEX "staff_receivable_repayments_userId_idx" ON "staff_receivable_repayments"("userId");

-- CreateIndex
CREATE INDEX "staff_receivable_repayments_stationId_idx" ON "staff_receivable_repayments"("stationId");

-- AddForeignKey
ALTER TABLE "staff_receivable_repayments" ADD CONSTRAINT "staff_receivable_repayments_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_receivable_repayments" ADD CONSTRAINT "staff_receivable_repayments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "TenantUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_receivable_repayments" ADD CONSTRAINT "staff_receivable_repayments_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "stations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

